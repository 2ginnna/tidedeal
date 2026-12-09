#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

mod settlement {
    include!("../../settlement.rs");
}

declare_id!("5V9oKAvtKGD5wioD4b1HZchxe74zUej5Jo4CwC4BQFNQ");

const BOTH: u8 = 3;
const BPS: i128 = 10_000;

#[program]
pub mod tidedeal_v2 {
    use super::*;

    pub fn create_voyage(ctx: Context<CreateVoyage>, args: Terms) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        let roles = [
            owner,
            args.charterer,
            args.verifier,
            args.backup_verifier,
            args.arbitrator,
            args.backup_arbitrator,
            args.fee_recipient,
        ];
        for (index, role) in roles.iter().enumerate() {
            require!(
                *role != Pubkey::default() && !roles[..index].contains(role),
                DealError::InvalidRoles
            );
        }
        let now = Clock::get()?.unix_timestamp;
        require!(
            args.report_deadline > now
                && args.review_seconds > 0
                && args.primary_seconds > 0
                && add_seconds(args.report_deadline, args.review_seconds)?
                    <= args.resolution_deadline,
            DealError::InvalidDeadlines
        );
        add_seconds(args.resolution_deadline, args.primary_seconds)?;
        require!(
            args.deposit_cap > 0
                && args.fee_cap <= args.deposit_cap
                && i128::from(args.owner_share_bps) <= BPS
                && i128::from(args.fee_bps) <= BPS,
            DealError::InvalidTerms
        );
        require!(
            args.terms_hash != [0; 32] && args.voyage_id != [0; 16],
            DealError::InvalidEvidence
        );

        ctx.accounts.voyage.set_inner(Voyage {
            owner,
            mint: ctx.accounts.mint.key(),
            bump: ctx.bumps.voyage,
            charterer: args.charterer,
            verifier: args.verifier,
            backup_verifier: args.backup_verifier,
            arbitrator: args.arbitrator,
            backup_arbitrator: args.backup_arbitrator,
            fee_recipient: args.fee_recipient,
            id: args.voyage_id,
            terms_hash: args.terms_hash,
            report_deadline: args.report_deadline,
            review_seconds: args.review_seconds,
            resolution_deadline: args.resolution_deadline,
            primary_seconds: args.primary_seconds,
            deposit_cap: args.deposit_cap,
            fee_cap: args.fee_cap,
            owner_min: args.owner_min,
            charterer_min: args.charterer_min,
            owner_share_bps: args.owner_share_bps,
            fee_bps: args.fee_bps,
            status: Status::Draft,
            terms_approvals: 0,
            outcome_approvals: 0,
            refund_approvals: 0,
            report_version: 0,
            report_hash: [0; 32],
            reviewer: Pubkey::default(),
            review_deadline: 0,
            dispute_version: 0,
            dispute_report_hash: [0; 32],
            dispute_hash: [0; 32],
            fallback_at: 0,
            decision_hash: [0; 32],
            decision_by: Pubkey::default(),
            report_owner_before: 0,
            report_charterer_before: 0,
            owner_before: 0,
            charterer_before: 0,
            compensation: 0,
            fee: 0,
        });
        Ok(())
    }

    pub fn accept_terms(ctx: Context<Party>, hash: [u8; 32]) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        require!(voyage.status == Status::Draft, DealError::InvalidStatus);
        require!(
            Clock::get()?.unix_timestamp < voyage.report_deadline,
            DealError::DeadlinePassed
        );
        require!(hash == voyage.terms_hash, DealError::InvalidEvidence);
        let bit = voyage.party_bit(ctx.accounts.party.key());
        approve(&mut voyage.terms_approvals, bit)?;
        if voyage.terms_approvals == BOTH {
            voyage.status = Status::Signed;
        }
        Ok(())
    }

    pub fn fund(ctx: Context<Fund>) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        require!(voyage.status == Status::Signed, DealError::InvalidStatus);
        require!(
            Clock::get()?.unix_timestamp < voyage.report_deadline,
            DealError::DeadlinePassed
        );
        check_ata(&ctx.accounts.source, voyage.charterer, voyage.mint)?;
        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: ctx.accounts.source.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.charterer.to_account_info(),
                },
            ),
            voyage.deposit_cap,
            ctx.accounts.mint.decimals,
        )?;
        voyage.status = Status::Funded;
        Ok(())
    }

    pub fn submit_report(ctx: Context<Actor>, report: Report) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let voyage = &mut ctx.accounts.voyage;
        let signer = ctx.accounts.actor.key();
        let review_until = match voyage.status {
            Status::Funded | Status::Disputed => {
                require!(signer == voyage.verifier, DealError::UnauthorizedVerifier);
                let end = add_seconds(now, voyage.review_seconds)?;
                require!(
                    end <= voyage.resolution_deadline
                        && (voyage.report_version != 0 || now < voyage.report_deadline),
                    DealError::DeadlinePassed
                );
                Some(end)
            }
            Status::Resolution => {
                require!(
                    signer == voyage.backup_verifier,
                    DealError::UnauthorizedVerifier
                );
                require!(voyage.reviewer != signer, DealError::AlreadyApproved);
                None
            }
            _ => return err!(DealError::InvalidStatus),
        };
        require!(
            report.digest != [0; 32] && report.digest != voyage.report_hash,
            DealError::InvalidEvidence
        );
        require!(
            voyage.report_version.checked_add(1) == Some(report.version),
            DealError::StaleReport
        );
        // A report can document a loss or an unfundable outcome. The final decision is validated separately.
        voyage.report_version = report.version;
        voyage.report_hash = report.digest;
        voyage.reviewer = signer;
        voyage.report_owner_before = report.owner_before;
        voyage.report_charterer_before = report.charterer_before;
        voyage.outcome_approvals = 0;
        voyage.refund_approvals = 0;
        clear_partial_proposal(voyage)?;
        if let Some(end) = review_until {
            voyage.review_deadline = end;
            voyage.status = Status::Review;
        }
        emit!(ReportSubmitted {
            voyage: voyage.key(),
            version: report.version,
            digest: report.digest,
            verifier: signer
        });
        Ok(())
    }

    pub fn accept_outcome(ctx: Context<Party>, version: u32, hash: [u8; 32]) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        require!(voyage.status == Status::Review, DealError::InvalidStatus);
        require!(
            Clock::get()?.unix_timestamp < voyage.review_deadline,
            DealError::DeadlinePassed
        );
        voyage.check_report(version, hash)?;
        let bit = voyage.party_bit(ctx.accounts.party.key());
        approve(&mut voyage.outcome_approvals, bit)?;
        if voyage.outcome_approvals == BOTH {
            let (owner_before, charterer_before) =
                (voyage.report_owner_before, voyage.report_charterer_before);
            confirm_payment(voyage, owner_before, charterer_before)?;
        }
        Ok(())
    }

    pub fn propose_partial(
        ctx: Context<ProposePartial>,
        version: u32,
        hash: [u8; 32],
        previous_id: u64,
        amount: u64,
    ) -> Result<()> {
        let voyage = &ctx.accounts.voyage;
        voyage.check_partial_window(version, hash)?;
        let mut partial = PartialSettlement::load(voyage)?;
        require!(partial.proposed == 0, DealError::PartialProposalExists);
        require!(
            previous_id == partial.proposal_id,
            DealError::StalePartialProposal
        );
        voyage.check_partial_amount(partial.paid, amount)?;
        partial.proposal_id = partial
            .proposal_id
            .checked_add(1)
            .ok_or(DealError::StalePartialProposal)?;
        partial.proposed = amount;
        partial.proposer = voyage.party_bit(ctx.accounts.party.key());
        partial.store(voyage)?;
        emit!(PartialProposed {
            voyage: voyage.key(),
            proposal_id: partial.proposal_id,
            report_version: version,
            amount,
            proposer: ctx.accounts.party.key(),
        });
        Ok(())
    }

    pub fn withdraw_partial(ctx: Context<Party>, proposal_id: u64) -> Result<()> {
        let voyage = &ctx.accounts.voyage;
        let mut partial = PartialSettlement::load(voyage)?;
        partial.check_proposal(proposal_id)?;
        require!(
            partial.proposer == voyage.party_bit(ctx.accounts.party.key()),
            DealError::UnauthorizedPartialSigner
        );
        partial.clear_proposal();
        partial.store(voyage)
    }

    pub fn accept_partial(
        ctx: Context<AcceptPartial>,
        version: u32,
        hash: [u8; 32],
        proposal_id: u64,
        amount: u64,
    ) -> Result<()> {
        let escrow = &ctx.accounts.escrow;
        let voyage = &escrow.voyage;
        voyage.check_partial_window(version, hash)?;
        let mut partial = PartialSettlement::load(voyage)?;
        partial.check_proposal(proposal_id)?;
        require!(partial.proposed == amount, DealError::StalePartialProposal);
        require!(
            partial.proposer != voyage.party_bit(ctx.accounts.party.key()),
            DealError::UnauthorizedPartialSigner
        );
        let total = voyage.check_partial_amount(partial.paid, amount)?;
        escrow.check_balance(partial.paid)?;
        check_ata(&ctx.accounts.owner_destination, voyage.owner, voyage.mint)?;
        escrow.transfer_to(ctx.accounts.owner_destination.to_account_info(), amount)?;
        partial.paid = total;
        partial.clear_proposal();
        partial.store(voyage)?;
        emit!(PartialPaid {
            voyage: voyage.key(),
            proposal_id,
            report_version: version,
            amount,
            cumulative_paid: total,
            approved_by: ctx.accounts.party.key(),
        });
        Ok(())
    }

    pub fn dispute(
        ctx: Context<Party>,
        version: u32,
        hash: [u8; 32],
        reason: [u8; 32],
    ) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        let by = ctx.accounts.party.key();
        let deadline = match voyage.status {
            Status::Funded => voyage.report_deadline,
            Status::Review => voyage.review_deadline,
            _ => return err!(DealError::InvalidStatus),
        };
        require!(
            Clock::get()?.unix_timestamp < deadline,
            DealError::DeadlinePassed
        );
        require!(reason != [0; 32], DealError::InvalidEvidence);
        voyage.check_report(version, hash)?;
        voyage.dispute_version = version;
        voyage.dispute_report_hash = hash;
        voyage.dispute_hash = reason;
        voyage.outcome_approvals = 0;
        voyage.refund_approvals = 0;
        voyage.status = Status::Disputed;
        clear_partial_proposal(voyage)?;
        emit!(DisputeOpened {
            voyage: voyage.key(),
            version,
            report_hash: hash,
            reason,
            by
        });
        Ok(())
    }

    pub fn escalate(ctx: Context<Actor>) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        let eligible_at = match voyage.status {
            Status::Funded => voyage.report_deadline,
            Status::Review => voyage.review_deadline,
            Status::Disputed => voyage.resolution_deadline,
            _ => return err!(DealError::InvalidStatus),
        };
        require!(
            Clock::get()?.unix_timestamp >= eligible_at,
            DealError::ResolutionTooEarly
        );
        voyage.fallback_at = add_seconds(eligible_at, voyage.primary_seconds)?;
        voyage.outcome_approvals = 0;
        voyage.refund_approvals = 0;
        voyage.status = Status::Resolution;
        clear_partial_proposal(voyage)?;
        Ok(())
    }

    pub fn resolve(ctx: Context<Actor>, decision: Decision) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        require!(
            voyage.status == Status::Resolution,
            DealError::InvalidStatus
        );
        let now = Clock::get()?.unix_timestamp;
        let authorized = if now < voyage.fallback_at {
            voyage.arbitrator
        } else {
            voyage.backup_arbitrator
        };
        require_keys_eq!(
            ctx.accounts.actor.key(),
            authorized,
            DealError::UnauthorizedArbitrator
        );
        voyage.check_report(decision.version, decision.report_hash)?;
        require!(decision.digest != [0; 32], DealError::InvalidEvidence);
        match decision.outcome {
            Resolution::Pay {
                owner_before,
                charterer_before,
            } => {
                require!(voyage.report_version > 0, DealError::InvalidEvidence);
                confirm_payment(voyage, owner_before, charterer_before)?;
            }
            Resolution::Refund => {
                require!(
                    PartialSettlement::load(voyage)?.paid == 0,
                    DealError::PartialPaymentLocked
                );
                voyage.status = Status::Refundable;
            }
        }
        voyage.decision_hash = decision.digest;
        voyage.decision_by = authorized;
        emit!(ResolutionRecorded {
            voyage: voyage.key(),
            version: decision.version,
            digest: decision.digest,
            by: authorized
        });
        Ok(())
    }

    pub fn accept_refund(ctx: Context<Party>, version: u32, hash: [u8; 32]) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        require!(
            matches!(
                voyage.status,
                Status::Funded | Status::Review | Status::Disputed | Status::Resolution
            ),
            DealError::InvalidStatus
        );
        voyage.check_report(version, hash)?;
        require!(
            PartialSettlement::load(voyage)?.paid == 0,
            DealError::PartialPaymentLocked
        );
        let bit = voyage.party_bit(ctx.accounts.party.key());
        approve(&mut voyage.refund_approvals, bit)?;
        if voyage.refund_approvals == BOTH {
            voyage.outcome_approvals = 0;
            voyage.status = Status::Refundable;
            clear_partial_proposal(voyage)?;
        }
        Ok(())
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        let voyage = &escrow.voyage;
        require!(voyage.status == Status::Payable, DealError::InvalidStatus);
        check_ata(&ctx.accounts.owner_destination, voyage.owner, voyage.mint)?;
        check_ata(
            &ctx.accounts.fee_destination,
            voyage.fee_recipient,
            voyage.mint,
        )?;
        check_ata(&escrow.refund_destination, voyage.charterer, voyage.mint)?;
        let paid = PartialSettlement::load(voyage)?.paid;
        escrow.check_balance(paid)?;
        let due = voyage
            .compensation
            .checked_sub(paid)
            .ok_or(DealError::BelowPartialPaid)?;
        let remainder = escrow
            .vault
            .amount
            .checked_sub(due)
            .and_then(|amount| amount.checked_sub(voyage.fee))
            .ok_or(DealError::InsufficientEscrow)?;
        escrow.transfer_to(ctx.accounts.owner_destination.to_account_info(), due)?;
        escrow.transfer_to(ctx.accounts.fee_destination.to_account_info(), voyage.fee)?;
        escrow.transfer_to(escrow.refund_destination.to_account_info(), remainder)?;
        escrow.close_vault()?;
        escrow.voyage.status = Status::Settled;
        Ok(())
    }

    pub fn refund(ctx: Context<ReleaseEscrow>) -> Result<()> {
        let escrow = ctx.accounts;
        require!(
            escrow.voyage.status == Status::Refundable,
            DealError::InvalidStatus
        );
        require!(
            PartialSettlement::load(&escrow.voyage)?.paid == 0,
            DealError::PartialPaymentLocked
        );
        check_ata(
            &escrow.refund_destination,
            escrow.voyage.charterer,
            escrow.voyage.mint,
        )?;
        escrow.transfer_to(
            escrow.refund_destination.to_account_info(),
            escrow.vault.amount,
        )?;
        escrow.close_vault()?;
        escrow.voyage.status = Status::Refunded;
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Terms {
    pub voyage_id: [u8; 16],
    pub terms_hash: [u8; 32],
    pub charterer: Pubkey,
    pub verifier: Pubkey,
    pub backup_verifier: Pubkey,
    pub arbitrator: Pubkey,
    pub backup_arbitrator: Pubkey,
    pub fee_recipient: Pubkey,
    pub report_deadline: i64,
    pub review_seconds: u32,
    pub resolution_deadline: i64,
    pub primary_seconds: u32,
    pub deposit_cap: u64,
    pub fee_cap: u64,
    pub owner_min: u64,
    pub charterer_min: u64,
    pub owner_share_bps: u16,
    pub fee_bps: u16,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Report {
    pub version: u32,
    pub digest: [u8; 32],
    pub owner_before: i64,
    pub charterer_before: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Decision {
    pub version: u32,
    pub report_hash: [u8; 32],
    pub digest: [u8; 32],
    pub outcome: Resolution,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum Resolution {
    Pay {
        owner_before: i64,
        charterer_before: i64,
    },
    Refund,
}

#[derive(Accounts)]
#[instruction(args: Terms)]
pub struct CreateVoyage<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(init, payer = owner, space = 8 + Voyage::INIT_SPACE,
        seeds = [b"voyage", owner.key().as_ref(), &args.voyage_id], bump)]
    pub voyage: Account<'info, Voyage>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Party<'info> {
    pub party: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        constraint = voyage.is_party(party.key()) @ DealError::UnauthorizedParty)]
    pub voyage: Account<'info, Voyage>,
}

#[derive(Accounts)]
pub struct ProposePartial<'info> {
    #[account(mut)]
    pub party: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        constraint = voyage.is_party(party.key()) @ DealError::UnauthorizedParty,
        realloc = PartialSettlement::ACCOUNT_LEN, realloc::payer = party, realloc::zero = true)]
    pub voyage: Account<'info, Voyage>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptPartial<'info> {
    #[account(constraint = escrow.voyage.is_party(party.key()) @ DealError::UnauthorizedParty)]
    pub party: Signer<'info>,
    pub escrow: ReleaseEscrow<'info>,
    #[account(mut)]
    pub owner_destination: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct Actor<'info> {
    pub actor: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump)]
    pub voyage: Account<'info, Voyage>,
}

#[derive(Accounts)]
pub struct Fund<'info> {
    #[account(mut)]
    pub charterer: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        has_one = charterer @ DealError::UnauthorizedParty, has_one = mint @ DealError::InvalidTokenAccount)]
    pub voyage: Account<'info, Voyage>,
    pub mint: Account<'info, Mint>,
    #[account(mut)]
    pub source: Account<'info, TokenAccount>,
    #[account(init, payer = charterer, seeds = [b"vault", voyage.key().as_ref()], bump,
        token::mint = mint, token::authority = voyage)]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    pub escrow: ReleaseEscrow<'info>,
    #[account(mut)]
    pub owner_destination: Account<'info, TokenAccount>,
    #[account(mut)]
    pub fee_destination: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
pub struct ReleaseEscrow<'info> {
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        has_one = mint @ DealError::InvalidTokenAccount, has_one = charterer @ DealError::UnauthorizedParty)]
    pub voyage: Account<'info, Voyage>,
    #[account(mut)]
    pub charterer: SystemAccount<'info>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"vault", voyage.key().as_ref()], bump,
        token::mint = mint, token::authority = voyage)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut)]
    pub refund_destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

impl<'info> ReleaseEscrow<'info> {
    fn check_balance(&self, paid: u64) -> Result<()> {
        let required = self
            .voyage
            .deposit_cap
            .checked_sub(paid)
            .ok_or(DealError::InsufficientEscrow)?;
        require!(self.vault.amount >= required, DealError::InsufficientEscrow);
        Ok(())
    }

    fn transfer_to(&self, destination: AccountInfo<'info>, amount: u64) -> Result<()> {
        if amount == 0 {
            return Ok(());
        }
        let seeds = self.voyage.signer_seeds();
        token::transfer_checked(
            CpiContext::new_with_signer(
                self.token_program.key(),
                TransferChecked {
                    from: self.vault.to_account_info(),
                    mint: self.mint.to_account_info(),
                    to: destination,
                    authority: self.voyage.to_account_info(),
                },
                &[&seeds],
            ),
            amount,
            self.mint.decimals,
        )
    }

    fn close_vault(&self) -> Result<()> {
        let seeds = self.voyage.signer_seeds();
        token::close_account(CpiContext::new_with_signer(
            self.token_program.key(),
            CloseAccount {
                account: self.vault.to_account_info(),
                destination: self.charterer.to_account_info(),
                authority: self.voyage.to_account_info(),
            },
            &[&seeds],
        ))
    }
}

#[account]
#[derive(InitSpace)]
pub struct Voyage {
    pub owner: Pubkey,
    pub charterer: Pubkey,
    pub verifier: Pubkey,
    pub backup_verifier: Pubkey,
    pub arbitrator: Pubkey,
    pub backup_arbitrator: Pubkey,
    pub fee_recipient: Pubkey,
    pub mint: Pubkey,
    pub id: [u8; 16],
    pub terms_hash: [u8; 32],
    pub report_deadline: i64,
    pub review_seconds: u32,
    pub resolution_deadline: i64,
    pub primary_seconds: u32,
    pub deposit_cap: u64,
    pub fee_cap: u64,
    pub owner_min: u64,
    pub charterer_min: u64,
    pub owner_share_bps: u16,
    pub fee_bps: u16,
    pub status: Status,
    pub terms_approvals: u8,
    pub outcome_approvals: u8,
    pub refund_approvals: u8,
    pub bump: u8,
    pub report_version: u32,
    pub report_hash: [u8; 32],
    pub reviewer: Pubkey,
    pub review_deadline: i64,
    pub dispute_version: u32,
    pub dispute_report_hash: [u8; 32],
    pub dispute_hash: [u8; 32],
    pub fallback_at: i64,
    pub decision_hash: [u8; 32],
    pub decision_by: Pubkey,
    pub report_owner_before: i64,
    pub report_charterer_before: i64,
    pub owner_before: i64,
    pub charterer_before: i64,
    pub compensation: u64,
    pub fee: u64,
}

impl Voyage {
    fn is_party(&self, key: Pubkey) -> bool {
        key == self.owner || key == self.charterer
    }

    fn party_bit(&self, key: Pubkey) -> u8 {
        if key == self.owner {
            1
        } else {
            2
        }
    }

    fn check_report(&self, version: u32, hash: [u8; 32]) -> Result<()> {
        require!(
            version == self.report_version && hash == self.report_hash,
            DealError::StaleReport
        );
        Ok(())
    }

    fn check_partial_window(&self, version: u32, hash: [u8; 32]) -> Result<()> {
        let deadline = match self.status {
            Status::Review => self.review_deadline,
            Status::Disputed => self.resolution_deadline,
            _ => return err!(DealError::InvalidStatus),
        };
        require!(
            Clock::get()?.unix_timestamp < deadline,
            DealError::DeadlinePassed
        );
        require!(self.report_version > 0, DealError::InvalidEvidence);
        self.check_report(version, hash)
    }

    fn check_partial_amount(&self, paid: u64, amount: u64) -> Result<u64> {
        let total = paid
            .checked_add(amount)
            .ok_or(DealError::InvalidPartialAmount)?;
        let (compensation, _) =
            settlement::calculate(self, self.report_owner_before, self.report_charterer_before)?;
        require!(
            amount > 0 && total <= compensation && total <= self.deposit_cap - self.fee_cap,
            DealError::InvalidPartialAmount
        );
        Ok(total)
    }

    fn signer_seeds(&self) -> [&[u8]; 4] {
        [
            b"voyage",
            self.owner.as_ref(),
            &self.id,
            core::slice::from_ref(&self.bump),
        ]
    }
}

// Keep the Voyage discriminator and body intact for existing contracts and clients.
// The first partial proposal funds and appends this ledger. Legacy accounts read as zero.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Default)]
struct PartialSettlement {
    paid: u64,
    proposal_id: u64,
    proposed: u64,
    proposer: u8,
}

impl PartialSettlement {
    const OFFSET: usize = Voyage::DISCRIMINATOR.len() + Voyage::INIT_SPACE;
    const ACCOUNT_LEN: usize = Self::OFFSET + Self::INIT_SPACE;

    fn load(voyage: &Account<Voyage>) -> Result<Self> {
        let account = voyage.to_account_info();
        let data = account.try_borrow_data()?;
        let tail = &data[Self::OFFSET..];
        if tail.is_empty() {
            return Ok(Self::default());
        }
        Self::try_from_slice(tail).map_err(|_| error!(ErrorCode::AccountDidNotDeserialize))
    }

    fn store(&self, voyage: &Account<Voyage>) -> Result<()> {
        let account = voyage.to_account_info();
        let mut data = account.try_borrow_mut_data()?;
        self.serialize(&mut &mut data[Self::OFFSET..])
            .map_err(|_| error!(ErrorCode::AccountDidNotSerialize))
    }

    fn check_proposal(&self, proposal_id: u64) -> Result<()> {
        require!(
            self.proposed > 0 && self.proposal_id == proposal_id,
            DealError::StalePartialProposal
        );
        Ok(())
    }

    fn clear_proposal(&mut self) {
        self.proposed = 0;
        self.proposer = 0;
    }
}

fn clear_partial_proposal(voyage: &Account<Voyage>) -> Result<()> {
    let mut partial = PartialSettlement::load(voyage)?;
    if partial.proposed > 0 {
        partial.clear_proposal();
        partial.store(voyage)?;
    }
    Ok(())
}

fn confirm_payment(
    voyage: &mut Account<Voyage>,
    owner_before: i64,
    charterer_before: i64,
) -> Result<()> {
    let (compensation, fee) = settlement::calculate(voyage, owner_before, charterer_before)?;
    require!(
        compensation >= PartialSettlement::load(voyage)?.paid,
        DealError::BelowPartialPaid
    );
    clear_partial_proposal(voyage)?;
    voyage.owner_before = owner_before;
    voyage.charterer_before = charterer_before;
    voyage.compensation = compensation;
    voyage.fee = fee;
    voyage.refund_approvals = 0;
    voyage.status = Status::Payable;
    Ok(())
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Draft,
    Signed,
    Funded,
    Review,
    Disputed,
    Resolution,
    Payable,
    Refundable,
    Settled,
    Refunded,
}

#[event]
pub struct ReportSubmitted {
    pub voyage: Pubkey,
    pub version: u32,
    pub digest: [u8; 32],
    pub verifier: Pubkey,
}

#[event]
pub struct DisputeOpened {
    pub voyage: Pubkey,
    pub version: u32,
    pub report_hash: [u8; 32],
    pub reason: [u8; 32],
    pub by: Pubkey,
}

#[event]
pub struct ResolutionRecorded {
    pub voyage: Pubkey,
    pub version: u32,
    pub digest: [u8; 32],
    pub by: Pubkey,
}

#[event]
pub struct PartialProposed {
    pub voyage: Pubkey,
    pub proposal_id: u64,
    pub report_version: u32,
    pub amount: u64,
    pub proposer: Pubkey,
}

#[event]
pub struct PartialPaid {
    pub voyage: Pubkey,
    pub proposal_id: u64,
    pub report_version: u32,
    pub amount: u64,
    pub cumulative_paid: u64,
    pub approved_by: Pubkey,
}

fn add_seconds(timestamp: i64, seconds: u32) -> Result<i64> {
    timestamp
        .checked_add(i64::from(seconds))
        .ok_or_else(|| error!(DealError::InvalidDeadlines))
}

fn approve(approvals: &mut u8, bit: u8) -> Result<()> {
    require!(*approvals & bit == 0, DealError::AlreadyApproved);
    *approvals |= bit;
    Ok(())
}

fn check_ata(account: &Account<TokenAccount>, owner: Pubkey, mint: Pubkey) -> Result<()> {
    require!(
        account.owner == owner
            && account.mint == mint
            && account.key() == get_associated_token_address(&owner, &mint),
        DealError::InvalidTokenAccount
    );
    Ok(())
}

#[error_code]
pub enum DealError {
    #[msg("Use distinct, nonzero participant addresses.")]
    InvalidRoles,
    #[msg("The deadlines do not allow the agreed review and resolution windows.")]
    InvalidDeadlines,
    #[msg("The agreement terms are invalid.")]
    InvalidTerms,
    #[msg("The report, terms, or decision digest is invalid.")]
    InvalidEvidence,
    #[msg("The action is unavailable in the current state.")]
    InvalidStatus,
    #[msg("The deadline for this action has passed.")]
    DeadlinePassed,
    #[msg("The independent resolution window has not started.")]
    ResolutionTooEarly,
    #[msg("The signer is not a party to this voyage.")]
    UnauthorizedParty,
    #[msg("The signer is not the designated verifier for this step.")]
    UnauthorizedVerifier,
    #[msg("The signer is not the active independent decision maker.")]
    UnauthorizedArbitrator,
    #[msg("The reference is not for the current report version.")]
    StaleReport,
    #[msg("The signer has already acted on this version.")]
    AlreadyApproved,
    #[msg("The token account does not match the agreement.")]
    InvalidTokenAccount,
    #[msg("The escrow cannot cover the locked amounts.")]
    InsufficientEscrow,
    #[msg("There is no positive shared gain.")]
    NoSharedGain,
    #[msg("The result is below a party's agreed minimum gain.")]
    BelowMinimumGain,
    #[msg("The result requires the reverse payment direction.")]
    UnsupportedPayoutDirection,
    #[msg("Compensation plus the fee exceeds the agreed deposit.")]
    PayoutAboveCap,
    #[msg("Withdraw the existing partial payment proposal before making another.")]
    PartialProposalExists,
    #[msg("The partial payment proposal no longer matches.")]
    StalePartialProposal,
    #[msg("The proposer may withdraw the proposal, and only the other party may approve it.")]
    UnauthorizedPartialSigner,
    #[msg(
        "The partial amount must be positive and within the reported compensation and fee reserve."
    )]
    InvalidPartialAmount,
    #[msg("Final compensation cannot be less than the amount already paid.")]
    BelowPartialPaid,
    #[msg("Cancellation and full refund are unavailable after a partial payment.")]
    PartialPaymentLocked,
}
