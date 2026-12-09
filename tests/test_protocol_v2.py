from hashlib import sha256
from pathlib import Path
from struct import pack

from solders.instruction import Instruction
from solders.keypair import Keypair
from solders.pubkey import Pubkey
from solders.token.state import TokenAccount

from test_protocol import (
    TOKEN, SYSTEM, TERMS, UNIT, LiteSettlementFixture, account,
)

PROGRAM = Pubkey.from_string("5V9oKAvtKGD5wioD4b1HZchxe74zUej5Jo4CwC4BQFNQ")
REPORT_DUE = 160
REVIEW_WINDOW = 40
RESOLUTION_DUE = 300
PRIMARY_WINDOW = 60
ZERO = bytes(32)
REPORT = sha256(b"report 1").digest()
REVISION = sha256(b"report 2").digest()
REASON = sha256(b"dispute reason").digest()
DECISION = sha256(b"resolution decision").digest()


def reference(version=1, digest=REPORT):
    return pack("<I", version) + digest


class SettlementV2Tests(LiteSettlementFixture):
    program_id = PROGRAM
    binary = Path(__file__).resolve().parents[1] / "target/deploy/tidedeal_v2.so"

    def setUp(self):
        super().setUp()
        self.backup_verifier, self.arbitrator, self.backup_arbitrator = (Keypair() for _ in range(3))
        for role in (self.backup_verifier, self.arbitrator, self.backup_arbitrator):
            self.assert_success(self.svm.airdrop(role.pubkey(), 1_000_000_000))

    def send_action(self, name, signer, accounts, data=b"", error=None):
        discriminator = sha256(f"global:{name}".encode()).digest()[:8]
        instruction = Instruction(PROGRAM, discriminator + data, accounts)
        return self.send(signer, instruction, error=error)

    def act(self, name, signer, data=b"", error=None):
        return self.send_action(name, signer, [
            account(signer.pubkey(), signer=True), account(self.voyage, True),
        ], data, error=error)

    def create_and_fund(self):
        roles = (self.charterer, self.verifier, self.backup_verifier, self.arbitrator,
                 self.backup_arbitrator, self.fee_owner)
        data = b"".join([self.voyage_id, TERMS, *(bytes(r.pubkey()) for r in roles),
            pack("<qIqIQQQQHH", REPORT_DUE, REVIEW_WINDOW, RESOLUTION_DUE, PRIMARY_WINDOW,
                 5_000 * UNIT, 1_000 * UNIT, UNIT, UNIT, 5_000, 1_000)])
        self.send_action("create_voyage", self.shipowner, [
            account(self.shipowner.pubkey(), True, True), account(self.mint), account(self.voyage, True),
            account(SYSTEM),
        ], data)
        for party in (self.shipowner, self.charterer):
            self.act("accept_terms", party, TERMS)
        self.send_action("fund", self.charterer, [
            account(self.charterer.pubkey(), True, True), account(self.voyage, True), account(self.mint),
            account(self.charterer_ata, True), account(self.vault, True), account(TOKEN), account(SYSTEM),
        ])

    def report(self, signer=None, version=1, digest=REPORT, gains=(1_000, 9_000), error=None):
        return self.act("submit_report", signer or self.verifier,
                        reference(version, digest) + pack("<qq", *(gain * UNIT for gain in gains)), error=error)

    def approve(self, version=1, digest=REPORT):
        for party in (self.shipowner, self.charterer):
            self.act("accept_outcome", party, reference(version, digest))

    def decide(self, signer, version=1, digest=REPORT, gains=(1_000, 9_000), error=None):
        data = b"\x01" if gains is None else b"\x00" + pack("<qq", *(gain * UNIT for gain in gains))
        return self.act("resolve", signer, reference(version, digest) + DECISION + data, error=error)

    def propose_partial(self, amount, signer=None, *, previous_id=0, report=reference(), error=None):
        party = signer or self.shipowner
        return self.send_action("propose_partial", party, [
            account(party.pubkey(), True, True), account(self.voyage, True), account(SYSTEM),
        ], report + pack("<QQ", previous_id, amount * UNIT), error=error)

    def accept_partial(self, amount, signer=None, *, proposal_id=1, report=reference(), owner=None, error=None):
        party = signer or self.charterer
        return self.send_action("accept_partial", party, [
            account(party.pubkey(), signer=True),
            account(self.voyage, True), account(self.charterer.pubkey(), True), account(self.mint),
            account(self.vault, True), account(self.charterer_ata, True), account(TOKEN),
            account(owner or self.owner_ata, True),
        ], report + pack("<QQ", proposal_id, amount * UNIT), error=error)

    def assert_partial_balance(self, paid):
        self.assertEqual(self.balances(), (paid * UNIT, 0, 1_000 * UNIT))
        vault = TokenAccount.from_bytes(self.svm.get_account(self.vault).data)
        self.assertEqual(vault.amount, (5_000 - paid) * UNIT)

    def release(self, action, signer=None, *, owner=None, fee=None, refund=None, error=None):
        accounts = [account(self.voyage, True), account(self.charterer.pubkey(), True), account(self.mint),
                    account(self.vault, True), account(refund or self.charterer_ata, True), account(TOKEN)]
        if action == "settle":
            accounts.extend([account(owner or self.owner_ata, True), account(fee or self.fee_ata, True)])
        return self.send_action(action, signer or self.stranger, accounts, error=error)

    def assert_closed(self, expected):
        self.assertEqual(self.balances(), tuple(value * UNIT for value in expected))
        self.assertIsNone(self.svm.get_account(self.vault))

    def test_finalized_payment_survives_deadlines_and_balances_sum_to_deposit(self):
        self.create_and_fund()
        self.report()
        self.set_time(139)
        self.approve()
        self.set_time(RESOLUTION_DUE + PRIMARY_WINDOW + 1)
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))
        owner, fee, charterer = self.balances()
        self.assertEqual(owner + fee + charterer - UNIT * 1_000, UNIT * 5_000)

    def test_no_unilateral_or_mutual_cancel_after_payment_is_final(self):
        self.create_and_fund()
        self.report()
        self.approve()
        self.act("accept_refund", self.charterer, reference(), error="InvalidStatus")
        self.act("accept_refund", self.shipowner, reference(), error="InvalidStatus")
        self.set_time(RESOLUTION_DUE)
        self.release("refund", self.charterer, error="InvalidStatus")
        self.assertEqual(self.balances(), (0, 0, 1_000 * UNIT))

    def test_final_approval_blocks_new_disputes_and_revisions(self):
        self.create_and_fund()
        self.report()
        self.approve()
        for party in (self.shipowner, self.charterer):
            self.act("dispute", party, reference() + REASON, error="InvalidStatus")
        self.report(version=2, digest=REVISION, error="InvalidStatus")
        self.act("escalate", self.stranger, error="InvalidStatus")

    def test_disputed_deposit_is_protected_after_expiry(self):
        self.create_and_fund()
        self.report()
        self.act("dispute", self.shipowner, reference() + REASON)
        self.set_time(RESOLUTION_DUE + PRIMARY_WINDOW)
        self.release("refund", self.charterer, error="InvalidStatus")
        self.act("escalate", self.stranger)
        self.release("refund", self.charterer, error="InvalidStatus")
        self.assertEqual(self.balances(), (0, 0, 1_000 * UNIT))

    def test_revised_report_needs_both_new_approvals(self):
        self.create_and_fund()
        self.report()
        self.act("accept_outcome", self.shipowner, reference())
        self.act("dispute", self.charterer, reference() + REASON)
        self.report(version=2, digest=REVISION)
        self.act("accept_outcome", self.charterer, reference(), error="StaleReport")
        self.act("accept_outcome", self.charterer, reference(2, REVISION))
        self.release("settle", error="InvalidStatus")
        self.act("accept_outcome", self.shipowner, reference(2, REVISION))
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_invalid_report_and_decision_signers_are_rejected(self):
        self.create_and_fund()
        self.report(signer=self.arbitrator, error="UnauthorizedVerifier")
        self.report(signer=self.backup_verifier, error="UnauthorizedVerifier")
        self.report()
        self.set_time(100 + REVIEW_WINDOW)
        self.act("escalate", self.stranger)
        self.decide(self.verifier, error="UnauthorizedArbitrator")
        self.decide(self.backup_arbitrator, error="UnauthorizedArbitrator")
        self.report(signer=self.arbitrator, version=2, digest=REVISION, error="UnauthorizedVerifier")

    def test_authorized_decision_cannot_override_payout_cap_or_minimum(self):
        self.create_and_fund()
        self.report()
        self.set_time(100 + REVIEW_WINDOW)
        self.act("escalate", self.stranger)
        self.decide(self.arbitrator, gains=(-4_000, 14_000), error="PayoutAboveCap")
        self.decide(self.arbitrator, gains=(0, 1), error="BelowMinimumGain")
        self.decide(self.arbitrator, gains=(9_000, 1_000), error="UnsupportedPayoutDirection")
        self.decide(self.arbitrator)
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_mutual_cancellation_and_no_obligation_decision_can_refund(self):
        self.create_and_fund()
        for signer in (self.shipowner, self.charterer):
            self.act("accept_refund", signer, reference(0, ZERO))
        self.release("refund")
        self.assert_closed((0, 0, 6_000))

    def test_no_obligation_decision_without_a_report_can_refund(self):
        self.create_and_fund()
        self.set_time(REPORT_DUE)
        self.act("escalate", self.stranger)
        self.decide(self.arbitrator, 0, ZERO, error="InvalidEvidence")
        self.decide(self.arbitrator, 0, ZERO, gains=None)
        self.release("refund")
        self.assert_closed((0, 0, 6_000))

    def test_no_response_and_late_escalation_activate_fallback_on_schedule(self):
        self.create_and_fund()
        self.report()
        self.act("accept_outcome", self.shipowner, reference())
        self.set_time(100 + REVIEW_WINDOW - 1)
        self.act("escalate", self.stranger, error="ResolutionTooEarly")
        self.set_time(100 + REVIEW_WINDOW + PRIMARY_WINDOW)
        self.act("accept_outcome", self.charterer, reference(), error="DeadlinePassed")
        self.act("escalate", self.stranger)
        self.decide(self.arbitrator, error="UnauthorizedArbitrator")
        self.decide(self.backup_arbitrator)
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_long_dispute_and_missing_verifier_can_use_independent_backups(self):
        self.create_and_fund()
        self.act("dispute", self.shipowner, reference(0, ZERO) + REASON)
        self.set_time(RESOLUTION_DUE)
        self.act("escalate", self.stranger)
        self.decide(self.arbitrator, 0, ZERO, error="InvalidEvidence")
        self.report(signer=self.backup_verifier)
        self.report(signer=self.backup_verifier, version=2, digest=REVISION, error="AlreadyApproved")
        self.set_time(RESOLUTION_DUE + PRIMARY_WINDOW)
        self.decide(self.backup_arbitrator)
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_revisions_cannot_push_review_past_the_resolution_deadline(self):
        self.create_and_fund()
        self.report()
        self.act("dispute", self.shipowner, reference() + REASON)
        self.set_time(RESOLUTION_DUE - REVIEW_WINDOW + 1)
        self.report(version=2, digest=REVISION, error="DeadlinePassed")
        self.set_time(RESOLUTION_DUE)
        self.act("escalate", self.stranger)
        self.decide(self.arbitrator)
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_permissionless_execution_cannot_redirect_or_repeat_payout(self):
        self.create_and_fund()
        self.report()
        self.approve()
        for override in ("owner", "fee", "refund"):
            self.release("settle", **{override: self.stranger_ata}, error="InvalidTokenAccount")
        self.assertEqual(self.balances(), (0, 0, 1_000 * UNIT))
        self.release("settle", self.stranger)
        self.assert_closed((3_500, 1_000, 1_500))
        self.release("settle", error="AccountNotInitialized")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_partial_requires_both_parties_to_agree_to_exact_amount_and_recipient(self):
        self.create_and_fund()
        self.report()
        legacy_size = len(self.svm.get_account(self.voyage).data)
        self.propose_partial(2_500, self.stranger, error="UnauthorizedParty")
        self.assertEqual(len(self.svm.get_account(self.voyage).data), legacy_size)
        self.propose_partial(2_500)
        self.assertEqual(len(self.svm.get_account(self.voyage).data), legacy_size + 25)
        self.assert_partial_balance(0)
        self.propose_partial(2_000, self.charterer, previous_id=1, error="PartialProposalExists")
        self.accept_partial(2_500, self.shipowner, error="UnauthorizedPartialSigner")
        self.accept_partial(2_500, self.stranger, error="UnauthorizedParty")
        self.accept_partial(2_499, error="StalePartialProposal")
        self.accept_partial(2_500, report=reference(2, REVISION), error="StaleReport")
        self.accept_partial(2_500, owner=self.stranger_ata, error="InvalidTokenAccount")
        self.assert_partial_balance(0)
        self.accept_partial(2_500)
        self.assert_partial_balance(2_500)
        self.accept_partial(2_500, error="StalePartialProposal")
        self.assert_partial_balance(2_500)

    def test_multiple_installments_are_deducted_and_final_fee_is_recalculated(self):
        self.create_and_fund()
        self.report()
        self.act("dispute", self.charterer, reference() + REASON)
        self.propose_partial(2_500)
        self.accept_partial(2_500)
        self.propose_partial(200, self.charterer, previous_id=1)
        self.accept_partial(200, self.shipowner, proposal_id=2)
        self.assert_partial_balance(2_700)
        self.accept_partial(200, self.shipowner, proposal_id=2, error="StalePartialProposal")
        # Revised joint gain is 8,000, so the final fee is 800 and compensation is 2,900.
        self.report(version=2, digest=REVISION, gains=(700, 7_300))
        self.approve(2, REVISION)
        self.assert_partial_balance(2_700)
        self.set_time(RESOLUTION_DUE + PRIMARY_WINDOW + 1)
        self.release("settle")
        self.assert_closed((2_900, 800, 2_300))
        owner, fee, charterer = self.balances()
        self.assertEqual(owner + fee + charterer - 1_000 * UNIT, 5_000 * UNIT)
        self.release("settle", error="AccountNotInitialized")
        self.assert_closed((2_900, 800, 2_300))

    def test_pending_partial_signature_cannot_survive_withdrawal_dispute_or_revision(self):
        self.create_and_fund()
        self.report()
        self.propose_partial(2_500)
        self.act("withdraw_partial", self.charterer, pack("<Q", 1), error="UnauthorizedPartialSigner")
        self.act("withdraw_partial", self.shipowner, pack("<Q", 1))
        self.propose_partial(2_500, error="StalePartialProposal")
        self.propose_partial(2_500, previous_id=1)
        self.accept_partial(2_500, error="StalePartialProposal")
        self.act("dispute", self.charterer, reference() + REASON)
        self.accept_partial(2_500, proposal_id=2, error="StalePartialProposal")
        self.propose_partial(2_500, previous_id=2)
        self.report(version=2, digest=REVISION)
        self.accept_partial(2_500, proposal_id=3, error="StaleReport")
        self.accept_partial(2_500, proposal_id=3, report=reference(2, REVISION), error="StalePartialProposal")
        self.assert_partial_balance(0)
        self.approve(2, REVISION)
        self.release("settle")
        self.assert_closed((3_500, 1_000, 1_500))

    def test_partial_requires_valid_gains_and_preserves_full_fee_reserve(self):
        self.create_and_fund()
        # At this gain, normal compensation is 4,300 and the current fee is 600,
        # but partial payments reserve the contractual fee cap of 1,000.
        self.report(gains=(-1_600, 7_600))
        self.propose_partial(0, error="InvalidPartialAmount")
        self.propose_partial(4_001, error="InvalidPartialAmount")
        self.propose_partial(5_001, error="InvalidPartialAmount")
        self.propose_partial(4_000)
        self.accept_partial(4_000)
        self.propose_partial(1, previous_id=1, error="InvalidPartialAmount")
        self.assert_partial_balance(4_000)
        self.act("dispute", self.charterer, reference() + REASON)
        self.report(version=2, digest=REVISION, gains=(0, 1))
        self.propose_partial(1, previous_id=1, report=reference(2, REVISION), error="BelowMinimumGain")
        self.assert_partial_balance(4_000)

    def test_partial_cannot_exceed_current_compensation_or_be_accepted_after_deadline(self):
        self.create_and_fund()
        self.report()
        self.propose_partial(3_501, error="InvalidPartialAmount")
        self.propose_partial(2_500)
        self.set_time(100 + REVIEW_WINDOW)
        self.accept_partial(2_500, error="DeadlinePassed")
        self.act("escalate", self.stranger)
        self.accept_partial(2_500, error="InvalidStatus")
        self.assert_partial_balance(0)

    def test_approval_and_independent_decision_cannot_undo_a_paid_installment(self):
        self.create_and_fund()
        self.report()
        self.propose_partial(2_500)
        self.accept_partial(2_500)
        for party in (self.shipowner, self.charterer):
            self.act("accept_refund", party, reference(), error="PartialPaymentLocked")
        self.act("dispute", self.charterer, reference() + REASON)
        self.release("refund", self.charterer, error="InvalidStatus")
        self.report(version=2, digest=REVISION, gains=(2_000, 6_000))
        self.act("accept_outcome", self.shipowner, reference(2, REVISION))
        self.act("accept_outcome", self.charterer, reference(2, REVISION), error="BelowPartialPaid")
        self.release("settle", error="InvalidStatus")
        self.set_time(100 + REVIEW_WINDOW)
        self.act("escalate", self.stranger)
        self.decide(self.arbitrator, 2, REVISION, gains=None, error="PartialPaymentLocked")
        self.decide(self.arbitrator, 2, REVISION, gains=(2_000, 6_000), error="BelowPartialPaid")
        self.assert_partial_balance(2_500)
        # A valid final determination can equal the cumulative amount and pay only fee and refund.
        self.decide(self.arbitrator, 2, REVISION, gains=(1_100, 6_900))
        self.release("settle")
        self.assert_closed((2_500, 800, 2_700))
