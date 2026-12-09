"""Loopback JSON-RPC for the TideDeal browser demo, backed by signed LiteSVM transactions."""

from argparse import ArgumentParser
from base64 import b64decode, b64encode
from collections import defaultdict
from dataclasses import dataclass
from html import escape
from http.server import BaseHTTPRequestHandler, HTTPServer
from json import dumps, loads
from pathlib import Path
from struct import pack
from time import time

from solders.hash import Hash
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.litesvm import LiteSVM
from solders.message import Message
from solders.pubkey import Pubkey
from solders.signature import Signature
from solders.system_program import ID as SYSTEM, create_account
from solders.token import ID as TOKEN
from solders.transaction import Transaction, VersionedTransaction
from solders.transaction_metadata import FailedTransactionMetadata, TransactionMetadata

PROGRAM = Pubkey.from_string("EkeRfd8JPtDfDoP7bKSVtDFRSnU5LDapVtoh9NMzRaxs")
V2_PROGRAM = Pubkey.from_string("5V9oKAvtKGD5wioD4b1HZchxe74zUej5Jo4CwC4BQFNQ")
GENESIS_HASH = str(Hash.hash(b"TideDeal local LiteSVM demo v1"))
ATA = Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
BINARY = Path(__file__).resolve().parents[1] / "target" / "deploy" / "tidedeal.so"
LOOPBACK_HOSTS = ("localhost", "127.0.0.1")


def meta(key, *, write=False, sign=False):
    return AccountMeta(key, sign, write)


def base58(data):
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    number = int.from_bytes(data, "big")
    encoded = ""
    while number:
        number, digit = divmod(number, 58)
        encoded = alphabet[digit] + encoded
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + encoded


@dataclass(frozen=True)
class Receipt:
    raw: str
    transaction: VersionedTransaction
    metadata: TransactionMetadata
    timestamp: int
    before: list[int]
    after: list[int]

    def transaction_result(self, encoding, slot):
        info = {"err": None, "fee": self.metadata.fee(), "logMessages": self.metadata.logs(),
                "preBalances": self.before, "postBalances": self.after,
                "computeUnitsConsumed": self.metadata.compute_units_consumed(), "status": {"Ok": None}}
        if encoding == "base64":
            data = [self.raw, "base64"]
        elif encoding == "jsonParsed" and isinstance(self.transaction.message, Message):
            message = self.transaction.message
            keys = [str(key) for key in message.account_keys]
            header = message.header

            def instruction_json(ix):
                return {"programId": keys[ix.program_id_index], "accounts": [keys[index] for index in ix.accounts],
                        "data": base58(ix.data)}

            def account_key(index, key):
                signer = index < header.num_required_signatures
                writable_end = (header.num_required_signatures - header.num_readonly_signed_accounts if signer
                                else len(keys) - header.num_readonly_unsigned_accounts)
                return {"pubkey": key, "signer": signer, "writable": index < writable_end, "source": "transaction"}

            data = {"signatures": [str(signature) for signature in self.transaction.signatures], "message": {
                "accountKeys": [account_key(index, key) for index, key in enumerate(keys)],
                "recentBlockhash": str(message.recent_blockhash), "instructions": [instruction_json(ix) for ix in message.instructions],
            }}
            info["innerInstructions"] = [{"index": index, "instructions": [instruction_json(ix.instruction()) for ix in group]}
                                         for index, group in enumerate(self.metadata.inner_instructions()) if group]
        else:
            raise RpcError(-32602, "The local receipt supports base64 or parsed legacy transactions")
        version = "legacy" if isinstance(self.transaction.message, Message) else self.transaction.version()
        return {"slot": slot, "blockTime": self.timestamp, "transaction": data, "meta": info, "version": version}


def spl_effects(raw, receipt):
    message = VersionedTransaction.from_bytes(b64decode(raw)).message
    if not isinstance(message, Message):
        return []
    keys = message.account_keys
    effects = []
    for group in receipt.inner_instructions():
        for entry in group:
            instruction = entry.instruction()
            if keys[instruction.program_id_index] != TOKEN or not instruction.data:
                continue
            accounts = [str(keys[index]) for index in instruction.accounts]
            if instruction.data[0] == 12:
                effects.append({"instruction": "TransferChecked", "source": accounts[0], "mint": accounts[1],
                                "destination": accounts[2], "amountInBaseUnits": str(int.from_bytes(instruction.data[1:9], "little")),
                                "decimals": instruction.data[9]})
            elif instruction.data[0] == 9:
                effects.append({"instruction": "CloseAccount", "account": accounts[0], "rentRecipient": accounts[1]})
    return effects


class RpcError(Exception):
    def __init__(self, code, message, data=None):
        self.response = {"code": code, "message": message, "data": data}


class Demo:
    def __init__(self):
        self.svm = LiteSVM().with_sigverify(True)
        self.svm.add_program_from_file(PROGRAM, BINARY)
        v2_binary = BINARY.with_name("tidedeal_v2.so")
        if v2_binary.is_file():
            self.svm.add_program_from_file(V2_PROGRAM, v2_binary)
        self.admin = Keypair()
        self.mint = Keypair()
        self.receipts = {}
        self.address_signatures = defaultdict(list)
        self.last_block = 0
        self.slot = self.svm.get_clock().slot
        self.funded_charterers = set()
        self.svm.airdrop(self.admin.pubkey(), 100_000_000_000)
        self.admin_tx([
            create_account({"from_pubkey": self.admin.pubkey(), "to_pubkey": self.mint.pubkey(), "space": 82,
                            "owner": TOKEN, "lamports": self.svm.minimum_balance_for_rent_exemption(82)}),
            Instruction(TOKEN, bytes([20, 6]) + bytes(self.admin.pubkey()) + b"\0", [meta(self.mint.pubkey(), write=True)]),
        ], self.mint)

    def admin_tx(self, instructions, *signers):
        tx = Transaction.new_signed_with_payer(instructions, self.admin.pubkey(), [self.admin, *signers], self.svm.latest_blockhash())
        result = self.svm.send_transaction(tx)
        if isinstance(result, FailedTransactionMetadata):
            raise RpcError(-32002, str(result.err()), {"logs": result.meta().logs()})

    def prepare_wallets(self, addresses):
        roles = [Pubkey.from_string(address) for address in addresses]
        if len(roles) not in (4, 7) or len(set(roles)) != len(roles) or not all(key.is_on_curve() for key in roles):
            raise RpcError(-32602, "Provide four v1 or seven v2 distinct wallet addresses")
        if roles[1] in self.funded_charterers:
            return str(self.mint.pubkey())
        for role in (*roles[:3], *roles[4:]):
            result = self.svm.airdrop(role, 1_000_000_000)
            if isinstance(result, FailedTransactionMetadata):
                raise RpcError(-32002, str(result.err()), {"logs": result.meta().logs()})
        token = Pubkey.find_program_address([bytes(roles[1]), bytes(TOKEN), bytes(self.mint.pubkey())], ATA)[0]
        self.admin_tx([
            Instruction(ATA, b"\x01", [meta(self.admin.pubkey(), write=True, sign=True), meta(token, write=True),
              meta(roles[1]), meta(self.mint.pubkey()), meta(SYSTEM), meta(TOKEN)]),
            Instruction(TOKEN, b"\x07" + pack("<Q", 6_000_000_000), [meta(self.mint.pubkey(), write=True),
              meta(token, write=True), meta(self.admin.pubkey(), sign=True)]),
        ])
        self.funded_charterers.add(roles[1])
        return str(self.mint.pubkey())

    def context(self, value):
        return {"context": {"slot": self.slot}, "value": value}

    def account(self, address):
        info = self.svm.get_account(Pubkey.from_string(address))
        return None if info is None else {
            "data": [b64encode(info.data).decode(), "base64"], "lamports": info.lamports,
            "owner": str(info.owner), "executable": info.executable, "rentEpoch": min(info.rent_epoch, 2**53 - 1), "space": len(info.data),
        }

    def rpc(self, method, params):
        clock = self.svm.get_clock()
        clock.unix_timestamp = int(time())
        self.svm.set_clock(clock)
        if method == "getGenesisHash":
            return GENESIS_HASH
        if method == "getVersion":
            return {"solana-core": "4.1.2", "feature-set": 0}
        if method in ("getBlockHeight", "getSlot"):
            return self.slot
        if method == "getAccountInfo":
            return self.context(self.account(params[0]))
        if method == "getBalance":
            return self.context(self.svm.get_balance(Pubkey.from_string(params[0])) or 0)
        if method == "tidedeal_prepareDemo":
            return self.prepare_wallets(params[0])
        if method == "getLatestBlockhash":
            if time() - self.last_block > 60:
                self.svm.expire_blockhash()
                self.last_block = time()
            return self.context({"blockhash": str(self.svm.latest_blockhash()), "lastValidBlockHeight": self.slot + 150})
        if method in ("sendTransaction", "simulateTransaction"):
            raw = b64decode(params[0], validate=True)
            tx = VersionedTransaction.from_bytes(raw)
            if method == "simulateTransaction":
                result = self.svm.simulate_transaction(tx)
                failed = isinstance(result, FailedTransactionMetadata)
                meta_result = result.meta()
                return self.context({"err": str(result.err()) if failed else None, "logs": meta_result.logs(),
                                     "unitsConsumed": meta_result.compute_units_consumed(), "accounts": None})
            keys = tx.message.account_keys
            before = [self.svm.get_balance(key) or 0 for key in keys]
            result = self.svm.send_transaction(tx)
            if isinstance(result, FailedTransactionMetadata):
                raise RpcError(-32002, str(result.err()), {"logs": result.meta().logs()})
            signature = str(result.signature())
            after = [self.svm.get_balance(key) or 0 for key in keys]
            self.receipts[signature] = Receipt(params[0], tx, result, clock.unix_timestamp, before, after)
            for key in set(keys):
                self.address_signatures[key].append(signature)
            return signature
        if method == "getSignatureStatuses":
            return self.context([{"slot": self.slot, "confirmations": 1, "err": None, "confirmationStatus": "confirmed",
                                  "status": {"Ok": None}} if signature in self.receipts else None for signature in params[0]])
        if method == "getSignaturesForAddress":
            address = Pubkey.from_string(params[0])
            options = params[1] if len(params) > 1 else {}
            signatures = self.address_signatures.get(address, [])
            before = options.get("before")
            end = signatures.index(before) if before in signatures else len(signatures)
            limit = min(int(options.get("limit", 1_000)), 1_000)
            return [{"signature": signature, "slot": self.slot, "err": None, "memo": None,
                     "blockTime": self.receipts[signature].timestamp, "confirmationStatus": "confirmed"}
                    for signature in reversed(signatures[max(0, end - limit):end])]
        if method == "getTransaction":
            signature = str(Signature.from_string(params[0]))
            receipt = self.receipts.get(signature)
            if receipt is None:
                return None
            encoding = params[1].get("encoding", "jsonParsed") if len(params) > 1 else "jsonParsed"
            return receipt.transaction_result(encoding, self.slot)
        raise RpcError(-32601, f"RPC method {method} is outside the local demo")


class Handler(BaseHTTPRequestHandler):
    def local_host(self):
        return self.headers.get("Host") in {f"{host}:{self.server.server_port}" for host in LOOPBACK_HOSTS}

    def respond(self, status, body=None):
        self.send_response(status)
        origin = self.headers.get("Origin")
        if origin in self.server.allowed_origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "content-type, solana-client")
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Vary", "Origin")
        if body is not None:
            self.send_header("Content-Type", "application/json")
        self.end_headers()
        if body is not None:
            self.wfile.write(dumps(body).encode())

    def do_OPTIONS(self):
        self.respond(204 if self.local_host() and self.headers.get("Origin") in self.server.allowed_origins else 403)

    def do_GET(self):
        try:
            if not self.local_host():
                self.respond(403)
                return
            section, key = self.path.strip("/").split("/", 1)
            demo = self.server.demo
            if section == "tx":
                entry = demo.receipts[str(Signature.from_string(key))]
                receipt = entry.metadata
                details = {"signature": key, "status": "confirmed in local LiteSVM", "slot": demo.slot,
                           "blockTime": entry.timestamp, "feeLamports": receipt.fee(),
                           "computeUnitsConsumed": receipt.compute_units_consumed(),
                           "splTokenEffects": spl_effects(entry.raw, receipt), "logs": receipt.logs()}
            elif section == "address":
                value = demo.account(key)
                if value is None:
                    raise KeyError(key)
                details = {"address": key, **value}
            else:
                raise KeyError(section)
        except (ValueError, KeyError):
            self.respond(404, {"message": "This local runtime has no matching account or transaction."})
            return
        body = f"""<!DOCTYPE html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>TideDeal Local Explorer</title>
<style>body{{color:#dcecf3;background:#0d1825;font:16px system-ui;max-width:960px;margin:36px auto;padding:0 18px}}
h1{{color:#7be5d7}}pre{{white-space:pre-wrap;overflow-wrap:anywhere;background:#162635;padding:16px;border:1px solid #355063;border-radius:8px}}</style>
<h1>TideDeal Local Explorer</h1><p>Records from the running local Solana VM. Test assets only.</p>
<pre>{escape(dumps(details, indent=2))}</pre></html>"""
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body.encode())

    def do_POST(self):
        origin = self.headers.get("Origin")
        if not self.local_host() or (origin and origin not in self.server.allowed_origins):
            self.respond(403)
            return
        request_id = None
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size < 32_768:
                raise RpcError(-32600, "Invalid request body size")
            request = loads(self.rfile.read(size))
            request_id = request.get("id")
            response = {"result": self.server.demo.rpc(request["method"], request.get("params", []))}
        except RpcError as error:
            response = {"error": error.response}
        except (ValueError, KeyError, AttributeError, TypeError) as error:
            response = {"error": {"code": -32602, "message": str(error)}}
        self.respond(200, {"jsonrpc": "2.0", "id": request_id, **response})

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8899)
    parser.add_argument("--web-port", type=int, action="append", default=[3000, 3001])
    options = parser.parse_args()
    with HTTPServer(("127.0.0.1", options.port), Handler) as server:
        server.allowed_origins = {f"http://{host}:{port}" for host in LOOPBACK_HOSTS for port in options.web_port}
        server.demo = Demo()
        print(f"TideDeal LiteSVM demo: http://127.0.0.1:{server.server_port}\nGenesis hash: {GENESIS_HASH}", flush=True)
        server.serve_forever()
