from hashlib import sha256
from pathlib import Path
from struct import pack

from solders.instruction import Instruction
from solders.keypair import Keypair
from solders.pubkey import Pubkey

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
