#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

declare_id!("EkeRfd8JPtDfDoP7bKSVtDFRSnU5LDapVtoh9NMzRaxs");

const BOTH_PARTIES: u8 = 3;
const BPS: i128 = 10_000;

#[program]
pub mod tidedeal {
    use super::*;

    pub fn create_voyage(ctx: Context<CreateVoyage>, args: VoyageTerms) -> Result<()> {
        let owner = ctx.accounts.owner.key();
        let roles = [owner, args.charterer, args.verifier, args.fee_recipient];
        for (index, role) in roles.iter().enumerate() {
            require!(
                *role != Pubkey::default() && !roles[..index].contains(role),
                DealError::InvalidRoles
            );
        }
        require!(
            args.terms_hash != [0; 32] && args.voyage_id != [0; 16],
            DealError::InvalidEvidence
        );
        require!(
            i128::from(args.owner_share_bps) <= BPS
                && i128::from(args.fee_bps) <= BPS
                && args.deposit_cap > 0
                && args.fee_cap <= args.deposit_cap,
            DealError::InvalidTerms
        );
        require!(
            args.deadline > Clock::get()?.unix_timestamp,
            DealError::DeadlinePassed
        );
        let voyage = &mut ctx.accounts.voyage;
        voyage.set_inner(Voyage {
            owner,
            charterer: args.charterer,
            verifier: args.verifier,
            fee_recipient: args.fee_recipient,
            mint: ctx.accounts.mint.key(),
            id: args.voyage_id,
            terms_hash: args.terms_hash,
            evidence_hash: [0; 32],
            deadline: args.deadline,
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
            bump: ctx.bumps.voyage,
            owner_before: 0,
            charterer_before: 0,
            compensation: 0,
            fee: 0,
        });
        Ok(())
    }

    pub fn accept_terms(ctx: Context<PartyAction>, terms_hash: [u8; 32]) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        voyage.before_deadline()?;
        require!(voyage.status == Status::Draft, DealError::InvalidStatus);
        require!(voyage.terms_hash == terms_hash, DealError::InvalidEvidence);
        let is_owner = ctx.accounts.party.key() == voyage.owner;
        add_approval(&mut voyage.terms_approvals, is_owner)?;
        if voyage.terms_approvals == BOTH_PARTIES {
            voyage.status = Status::Signed;
        }
        Ok(())
    }

    pub fn fund(ctx: Context<Fund>) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        voyage.before_deadline()?;
        require!(voyage.status == Status::Signed, DealError::InvalidStatus);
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

    pub fn attest(ctx: Context<Attest>, args: Outcome) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        voyage.before_deadline()?;
        require!(voyage.status == Status::Funded, DealError::InvalidStatus);
        require!(args.evidence_hash != [0; 32], DealError::InvalidEvidence);
        let (compensation, fee) = voyage.calculate(&args)?;
        voyage.evidence_hash = args.evidence_hash;
        voyage.owner_before = args.owner_before;
        voyage.charterer_before = args.charterer_before;
        voyage.compensation = compensation;
        voyage.fee = fee;
        voyage.status = Status::Attested;
        Ok(())
    }

    pub fn accept_outcome(ctx: Context<PartyAction>, evidence_hash: [u8; 32]) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        voyage.before_deadline()?;
        require!(voyage.status == Status::Attested, DealError::InvalidStatus);
        require!(
            voyage.evidence_hash == evidence_hash,
            DealError::InvalidEvidence
        );
        let is_owner = ctx.accounts.party.key() == voyage.owner;
        add_approval(&mut voyage.outcome_approvals, is_owner)
    }

    pub fn dispute(ctx: Context<PartyAction>) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        voyage.before_deadline()?;
        require!(
            matches!(voyage.status, Status::Funded | Status::Attested),
            DealError::InvalidStatus
        );
        voyage.status = Status::Disputed;
        Ok(())
    }

    pub fn accept_refund(ctx: Context<PartyAction>) -> Result<()> {
        let voyage = &mut ctx.accounts.voyage;
        require!(voyage.holds_deposit(), DealError::InvalidStatus);
        let is_owner = ctx.accounts.party.key() == voyage.owner;
        add_approval(&mut voyage.refund_approvals, is_owner)
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        let voyage = &escrow.voyage;
        voyage.before_deadline()?;
        require!(voyage.status == Status::Attested, DealError::InvalidStatus);
        require!(
            voyage.refund_approvals != BOTH_PARTIES,
            DealError::RefundAlreadyAgreed
        );
        require!(
            voyage.outcome_approvals == BOTH_PARTIES,
            DealError::MissingOutcomeApprovals
        );
        check_ata(&ctx.accounts.owner_destination, voyage.owner, voyage.mint)?;
        check_ata(
            &ctx.accounts.fee_destination,
            voyage.fee_recipient,
            voyage.mint,
        )?;
        check_ata(&escrow.refund_destination, voyage.charterer, voyage.mint)?;
        let remainder = escrow
            .vault
            .amount
            .checked_sub(voyage.compensation)
            .and_then(|balance| balance.checked_sub(voyage.fee))
            .ok_or(DealError::InsufficientEscrow)?;
        escrow.transfer_to(
            ctx.accounts.owner_destination.to_account_info(),
            voyage.compensation,
        )?;
        escrow.transfer_to(ctx.accounts.fee_destination.to_account_info(), voyage.fee)?;
        escrow.transfer_to(escrow.refund_destination.to_account_info(), remainder)?;
        escrow.close_vault()?;
        escrow.voyage.status = Status::Settled;
        Ok(())
    }

    pub fn refund(ctx: Context<ReleaseEscrow>) -> Result<()> {
        let escrow = ctx.accounts;
        let voyage = &escrow.voyage;
        require!(voyage.holds_deposit(), DealError::InvalidStatus);
        let expired = Clock::get()?.unix_timestamp >= voyage.deadline;
        require!(
            voyage.refund_approvals == BOTH_PARTIES
                || (expired && escrow.party.key() == voyage.charterer),
            DealError::RefundUnavailable
        );
        check_ata(&escrow.refund_destination, voyage.charterer, voyage.mint)?;
        escrow.transfer_to(
            escrow.refund_destination.to_account_info(),
            escrow.vault.amount,
        )?;
        escrow.close_vault()?;
        escrow.voyage.status = Status::Cancelled;
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct VoyageTerms {
    pub voyage_id: [u8; 16],
    pub terms_hash: [u8; 32],
    pub charterer: Pubkey,
    pub verifier: Pubkey,
    pub fee_recipient: Pubkey,
    pub deadline: i64,
    pub deposit_cap: u64,
    pub fee_cap: u64,
    pub owner_min: u64,
    pub charterer_min: u64,
    pub owner_share_bps: u16,
    pub fee_bps: u16,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Outcome {
    pub evidence_hash: [u8; 32],
    pub owner_before: i64,
    pub charterer_before: i64,
}

#[derive(Accounts)]
#[instruction(args: VoyageTerms)]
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
pub struct PartyAction<'info> {
    pub party: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        constraint = voyage.is_party(party.key()) @ DealError::UnauthorizedParty)]
    pub voyage: Account<'info, Voyage>,
}

#[derive(Accounts)]
pub struct Attest<'info> {
    pub verifier: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        has_one = verifier @ DealError::UnauthorizedVerifier)]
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
    pub party: Signer<'info>,
    #[account(mut, seeds = [b"voyage", voyage.owner.as_ref(), &voyage.id], bump = voyage.bump,
        constraint = voyage.is_party(party.key()) @ DealError::UnauthorizedParty,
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
    pub fee_recipient: Pubkey,
    pub mint: Pubkey,
    pub id: [u8; 16],
    pub terms_hash: [u8; 32],
    pub evidence_hash: [u8; 32],
    pub deadline: i64,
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
    pub owner_before: i64,
    pub charterer_before: i64,
    pub compensation: u64,
    pub fee: u64,
}

impl Voyage {
    fn is_party(&self, key: Pubkey) -> bool {
        key == self.owner || key == self.charterer
    }

    fn holds_deposit(&self) -> bool {
        matches!(
            self.status,
            Status::Funded | Status::Attested | Status::Disputed
        )
    }

    fn before_deadline(&self) -> Result<()> {
        require!(
            Clock::get()?.unix_timestamp < self.deadline,
            DealError::DeadlinePassed
        );
        Ok(())
    }

    fn signer_seeds(&self) -> [&[u8]; 4] {
        [
            b"voyage",
            self.owner.as_ref(),
            &self.id,
            core::slice::from_ref(&self.bump),
        ]
    }

    fn calculate(&self, outcome: &Outcome) -> Result<(u64, u64)> {
        // i128 covers the sum of two i64 inputs and basis-point products without overflow.
        let shared_gain = i128::from(outcome.owner_before) + i128::from(outcome.charterer_before);
        require!(shared_gain > 0, DealError::NoSharedGain);
        let fee = (shared_gain * i128::from(self.fee_bps) / BPS).min(i128::from(self.fee_cap));
        let owner_net = (shared_gain - fee) * i128::from(self.owner_share_bps) / BPS;
        let charterer_net = shared_gain - fee - owner_net;
        require!(
            owner_net >= i128::from(self.owner_min)
                && charterer_net >= i128::from(self.charterer_min),
            DealError::BelowMinimumGain
        );
        let compensation = owner_net - i128::from(outcome.owner_before);
        require!(compensation >= 0, DealError::UnsupportedPayoutDirection);
        require!(
            compensation + fee <= i128::from(self.deposit_cap),
            DealError::PayoutAboveCap
        );
        Ok((compensation as u64, fee as u64))
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Draft,
    Signed,
    Funded,
    Attested,
    Settled,
    Disputed,
    Cancelled,
}

fn add_approval(approvals: &mut u8, is_owner: bool) -> Result<()> {
    let bit = if is_owner { 1 } else { 2 };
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
    #[msg("All role addresses must be distinct and nonzero.")]
    InvalidRoles,
    #[msg("The contract terms are invalid.")]
    InvalidTerms,
    #[msg("The supplied terms or evidence does not match the contract.")]
    InvalidEvidence,
    #[msg("The contract deadline has passed.")]
    DeadlinePassed,
    #[msg("The current contract status does not allow this action.")]
    InvalidStatus,
    #[msg("Only a contract party can perform this action.")]
    UnauthorizedParty,
    #[msg("Only the designated verifier can attest.")]
    UnauthorizedVerifier,
    #[msg("This party already approved.")]
    AlreadyApproved,
    #[msg("Both parties must approve the verified outcome.")]
    MissingOutcomeApprovals,
    #[msg("The token account does not match the agreed mint and owner.")]
    InvalidTokenAccount,
    #[msg("The payout is higher than the escrow cap.")]
    PayoutAboveCap,
    #[msg("The vault has insufficient funds.")]
    InsufficientEscrow,
    #[msg("The refund requires both parties' approval or expiry and the charterer's signature.")]
    RefundUnavailable,
    #[msg("The verified result has no positive shared gain.")]
    NoSharedGain,
    #[msg("The verified result is below an agreed minimum gain.")]
    BelowMinimumGain,
    #[msg("This contract only supports payments from the charterer to the shipowner.")]
    UnsupportedPayoutDirection,
    #[msg("Both parties already approved a refund.")]
    RefundAlreadyAgreed,
}
