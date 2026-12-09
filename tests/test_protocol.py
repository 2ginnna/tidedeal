import unittest
from hashlib import sha256
from pathlib import Path
from struct import pack

from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.litesvm import LiteSVM
from solders.pubkey import Pubkey
from solders.system_program import ID as SYSTEM, create_account
from solders.token import ID as TOKEN
from solders.token.state import TokenAccount
from solders.transaction import Transaction
from solders.transaction_metadata import FailedTransactionMetadata

PROGRAM = Pubkey.from_string("EkeRfd8JPtDfDoP7bKSVtDFRSnU5LDapVtoh9NMzRaxs")
ASSOCIATED = Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
TERMS = sha256(b"TideDeal fictional voyage terms").digest()
EVIDENCE = sha256(b"Independent reviewer: fictional arrival and fuel report").digest()
UNIT = 1_000_000
DEADLINE = 200
BINARY = Path(__file__).resolve().parents[1] / "target" / "deploy" / "tidedeal.so"


def account(key, writable=False, signer=False):
    return AccountMeta(key, signer, writable)


def program_instruction(name, accounts, data=b""):
    discriminator = sha256(f"global:{name}".encode()).digest()[:8]
    return Instruction(PROGRAM, discriminator + data, accounts)


def ata(owner, mint):
    return Pubkey.find_program_address([bytes(owner), bytes(TOKEN), bytes(mint)], ASSOCIATED)[0]


class LiteSettlementFixture(unittest.TestCase):
    program_id = PROGRAM
    binary = BINARY

    def setUp(self):
        self.svm = LiteSVM()
        self.svm.add_program_from_file(self.program_id, self.binary)
        self.set_time(100)
        self.shipowner, self.charterer, self.verifier, self.fee_owner, self.stranger = (
            Keypair() for _ in range(5)
        )
        for role in (self.shipowner, self.charterer, self.verifier, self.fee_owner, self.stranger):
            self.assert_success(self.svm.airdrop(role.pubkey(), 2_000_000_000))
        self.mint = self.make_mint()
        self.owner_ata = self.make_ata(self.shipowner.pubkey(), self.mint)
        self.charterer_ata = self.make_ata(self.charterer.pubkey(), self.mint)
        self.fee_ata = self.make_ata(self.fee_owner.pubkey(), self.mint)
        self.stranger_ata = self.make_ata(self.stranger.pubkey(), self.mint)
        self.send(self.shipowner, Instruction(TOKEN, b"\x07" + pack("<Q", 6_000 * UNIT), [
            account(self.mint, True), account(self.charterer_ata, True),
            account(self.shipowner.pubkey(), signer=True),
        ]))
        self.voyage_id = b"TIDEDEAL-TEST-01"
        self.voyage = Pubkey.find_program_address([
            b"voyage", bytes(self.shipowner.pubkey()), self.voyage_id,
        ], self.program_id)[0]
        self.vault = Pubkey.find_program_address([b"vault", bytes(self.voyage)], self.program_id)[0]

    def assert_success(self, result):
        if isinstance(result, FailedTransactionMetadata):
            self.fail(f"{result.err()}\n" + "\n".join(result.meta().logs()))
        return result

    def set_time(self, time):
        clock = self.svm.get_clock()
        clock.unix_timestamp = time
        self.svm.set_clock(clock)

    def send(self, payer, *instructions, extra_signers=(), error=None):
        self.svm.expire_blockhash()
        tx = Transaction.new_signed_with_payer(
            list(instructions), payer.pubkey(), [payer, *extra_signers], self.svm.latest_blockhash(),
        )
        result = self.svm.send_transaction(tx)
        if error is None:
            return self.assert_success(result)
        self.assertIsInstance(result, FailedTransactionMetadata)
        self.assertIn(error, "\n".join(result.meta().logs()))
        return result

    def make_mint(self):
        mint = Keypair()
        payer = self.shipowner.pubkey()
        self.send(self.shipowner, create_account({
            "from_pubkey": payer, "to_pubkey": mint.pubkey(), "owner": TOKEN, "space": 82,
            "lamports": self.svm.minimum_balance_for_rent_exemption(82),
        }), Instruction(TOKEN, bytes([20, 6]) + bytes(payer) + b"\0", [
            account(mint.pubkey(), True),
        ]), extra_signers=(mint,))
        return mint.pubkey()

    def make_ata(self, owner, mint):
        address = ata(owner, mint)
        self.send(self.shipowner, Instruction(ASSOCIATED, b"\x01", [
            account(self.shipowner.pubkey(), True, True), account(address, True),
            account(owner), account(mint), account(SYSTEM), account(TOKEN),
        ]))
        return address

    def balances(self):
        return tuple(TokenAccount.from_bytes(self.svm.get_account(key).data).amount for key in (
            self.owner_ata, self.fee_ata, self.charterer_ata,
        ))


class SettlementTests(LiteSettlementFixture):
    def create(self, *, cap=5_000, owner_min=1):
        data = b"".join([self.voyage_id, TERMS, bytes(self.charterer.pubkey()),
            bytes(self.verifier.pubkey()), bytes(self.fee_owner.pubkey()),
            pack("<qQQQQHH", DEADLINE, cap * UNIT, 1_000 * UNIT, owner_min * UNIT,
                 UNIT, 5_000, 1_000)])
        return self.send(self.shipowner, program_instruction("create_voyage", [
            account(self.shipowner.pubkey(), True, True), account(self.mint),
            account(self.voyage, True), account(SYSTEM),
        ], data))

    def party_action(self, name, signer, digest=b"", error=None):
        return self.send(signer, program_instruction(name, [
            account(signer.pubkey(), signer=True), account(self.voyage, True),
        ], digest), error=error)

    def fund(self, *, signer=None, mint=None, source=None, error=None):
        signer = signer or self.charterer
        return self.send(signer, program_instruction("fund", [
            account(signer.pubkey(), True, True), account(self.voyage, True),
            account(mint or self.mint), account(source or self.charterer_ata, True),
            account(self.vault, True), account(TOKEN), account(SYSTEM),
        ]), error=error)

    def fund_agreed_deal(self, **terms):
        self.create(**terms)
        self.party_action("accept_terms", self.shipowner, TERMS)
        self.party_action("accept_terms", self.charterer, TERMS)
        return self.fund()

    def attest(self, *, signer=None, owner_before=1_000, charterer_before=9_000, error=None):
        signer = signer or self.verifier
        return self.send(signer, program_instruction("attest", [
            account(signer.pubkey(), signer=True), account(self.voyage, True),
        ], EVIDENCE + pack("<qq", owner_before * UNIT, charterer_before * UNIT)), error=error)

    def approve_outcome(self):
        for signer in (self.shipowner, self.charterer):
            self.party_action("accept_outcome", signer, EVIDENCE)

    def release(self, name, signer=None, *, owner_ata=None, refund_ata=None, error=None):
        signer = signer or self.charterer
        accounts = [account(signer.pubkey(), signer=True), account(self.voyage, True),
            account(self.charterer.pubkey(), True), account(self.mint), account(self.vault, True),
            account(refund_ata or self.charterer_ata, True), account(TOKEN)]
        if name == "settle":
            accounts.extend([account(owner_ata or self.owner_ata, True), account(self.fee_ata, True)])
        return self.send(signer, program_instruction(name, accounts), error=error)

    def test_full_settlement_and_duplicate_payout(self):
        self.fund_agreed_deal()
        self.assertEqual(self.balances(), (0, 0, 1_000 * UNIT))
        self.attest()
        self.approve_outcome()
        receipt = self.release("settle", self.shipowner)
        self.assertEqual(self.balances(), (3_500 * UNIT, 1_000 * UNIT, 1_500 * UNIT))
        self.assertIsNone(self.svm.get_account(self.vault))
        self.assertIsNotNone(self.svm.get_transaction(receipt.signature()))
        self.release("settle", error="AccountNotInitialized")
        self.assertEqual(self.balances(), (3_500 * UNIT, 1_000 * UNIT, 1_500 * UNIT))

    def test_both_parties_must_approve_matching_terms(self):
        self.create()
        self.party_action("accept_terms", self.stranger, TERMS, "UnauthorizedParty")
        self.party_action("accept_terms", self.shipowner, EVIDENCE, "InvalidEvidence")
        self.party_action("accept_terms", self.shipowner, TERMS)
        self.party_action("accept_terms", self.shipowner, TERMS, "AlreadyApproved")
        self.fund(error="InvalidStatus")
        self.assertIsNone(self.svm.get_account(self.vault))

    def test_only_verifier_can_attest_and_both_parties_must_approve_result(self):
        self.fund_agreed_deal()
        self.release("settle", error="InvalidStatus")
        self.attest(signer=self.shipowner, error="UnauthorizedVerifier")
        self.attest()
        self.party_action("accept_outcome", self.shipowner, TERMS, "InvalidEvidence")
        self.party_action("accept_outcome", self.shipowner, EVIDENCE)
        self.release("settle", error="MissingOutcomeApprovals")
        self.assertEqual(self.balances(), (0, 0, 1_000 * UNIT))

    def test_funding_rejects_wrong_mint_and_payer(self):
        self.create()
        for signer in (self.shipowner, self.charterer):
            self.party_action("accept_terms", signer, TERMS)
        self.fund(signer=self.stranger, error="UnauthorizedParty")
        self.fund(mint=self.make_mint(), error="InvalidTokenAccount")
        self.fund(source=self.stranger_ata, error="InvalidTokenAccount")
        self.assertIsNone(self.svm.get_account(self.vault))

    def test_settlement_rejects_wrong_mint_and_token_owner(self):
        self.fund_agreed_deal()
        self.attest()
        self.approve_outcome()
        wrong_mint_ata = self.make_ata(self.shipowner.pubkey(), self.make_mint())
        self.release("settle", owner_ata=wrong_mint_ata, error="InvalidTokenAccount")
        self.release("settle", owner_ata=self.stranger_ata, error="InvalidTokenAccount")
        self.release("settle", refund_ata=self.stranger_ata, error="InvalidTokenAccount")
        self.assertEqual(self.balances(), (0, 0, 1_000 * UNIT))

    def test_payout_cap_minimum_and_direction(self):
        self.fund_agreed_deal(cap=4_000, owner_min=4_000)
        self.attest(error="PayoutAboveCap")
        self.attest(owner_before=100, charterer_before=100, error="BelowMinimumGain")
        self.attest(owner_before=9_000, charterer_before=1_000, error="UnsupportedPayoutDirection")
        self.attest(owner_before=-10_000, charterer_before=9_000, error="NoSharedGain")
        self.assertEqual(self.balances(), (0, 0, 2_000 * UNIT))

    def test_dispute_blocks_payout_and_requires_mutual_early_refund(self):
        self.fund_agreed_deal()
        self.attest()
        self.approve_outcome()
        self.party_action("dispute", self.shipowner)
        self.release("settle", error="InvalidStatus")
        self.party_action("accept_refund", self.shipowner)
        self.release("refund", error="RefundUnavailable")
        self.party_action("accept_refund", self.charterer)
        self.release("refund", self.shipowner)
        self.assertEqual(self.balances(), (0, 0, 6_000 * UNIT))
        self.assertIsNone(self.svm.get_account(self.vault))

    def test_expiry_blocks_payout_and_only_charterer_can_reclaim(self):
        self.fund_agreed_deal()
        self.attest()
        self.approve_outcome()
        self.set_time(DEADLINE)
        self.release("settle", error="DeadlinePassed")
        self.release("refund", self.shipowner, error="RefundUnavailable")
        self.release("refund", refund_ata=self.stranger_ata, error="InvalidTokenAccount")
        self.release("refund")
        self.assertEqual(self.balances(), (0, 0, 6_000 * UNIT))
        self.assertIsNone(self.svm.get_account(self.vault))

    def test_mutual_refund_approval_blocks_settlement(self):
        self.fund_agreed_deal()
        self.attest()
        self.approve_outcome()
        self.party_action("accept_refund", self.shipowner)
        self.party_action("accept_refund", self.charterer)
        self.release("settle", error="RefundAlreadyAgreed")
        self.release("refund")
        self.assertEqual(self.balances(), (0, 0, 6_000 * UNIT))
