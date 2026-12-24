"""Run native and companion servers together against a disposable package."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

BASE = Path(__file__).resolve().parent
SWITCH = "BLOOD_SHARIFHSN_LSP"
OVERLAP = ("completion", "signatureHelp", "inlayHint", "rename",
           "references", "semanticTokens", "documentHighlight")


class Server:
    def __init__(self, command, root, env):
        self.proc = subprocess.Popen(command, cwd=root, env=env, stdin=-1, stdout=-1)
        self.serial = 0

    def send(self, method, params, notify=False):
        self.serial += 1
        data = dict(jsonrpc="2.0", method=method, params=params)
        if not notify:
            data["id"] = self.serial
        body = json.dumps(data).encode()
        self.proc.stdin.write(b"Content-Length: %d\r\n\r\n" % len(body) + body)
        self.proc.stdin.flush()
        if notify:
            return
        while True:
            size = None
            while True:
                line = self.proc.stdout.readline()
                if not line:
                    raise RuntimeError(f"server exited during {method}")
                if not line.strip():
                    break
                if line.lower().startswith(b"content-length:"):
                    size = int(line.partition(b":")[2])
            reply = json.loads(self.proc.stdout.read(size))
            if reply.get("id") == self.serial:
                assert "error" not in reply, reply
                return reply["result"]

    def close(self):
        if self.proc.poll() is None:
            self.send("shutdown", None)
            self.send("exit", None, True)
            self.proc.stdin.close()
            self.proc.wait(timeout=10)


def compare(root, env, launcher, tools):
    fork = SWITCH in env or env.get("BLOOD_ANALYZER") == "1" or "--analyzer" in launcher
    source = root / "example/main.blood"
    text = """namespace example
priv fn twice(value: u8) -> u8 { value + value }
pub fn main() -> u8 {
    let count = twice(2)
    count
}
"""
    source.write_text(text)
    doc = dict(uri=source.as_uri())
    native = Server(launcher, root, env)
    helper = Server(tools, root, env)
    try:
        for server in (native, helper):
            reply = server.send("initialize", dict(processId=None, rootUri=root.as_uri(), capabilities={}))
            server.caps = reply["capabilities"]
            server.send("initialized", {}, True)
            server.send("textDocument/didOpen", dict(textDocument=dict(**doc, languageId="blood", version=1, text=text)), True)
        for key in OVERLAP:
            assert bool(native.caps.get(key+"Provider")) == fork, (key, native.caps)
            assert bool(helper.caps.get(key+"Provider")) != fork, (key, helper.caps)
        for key in ("callHierarchy", "typeDefinition", "implementation", "documentFormatting"):
            assert helper.caps[key+"Provider"]
        at = dict(textDocument=doc, position=dict(line=3, character=17))
        assert native.send("textDocument/definition", at)["range"]["start"]["line"] == 1
        owner = native if fork else helper
        refs = owner.send("textDocument/references", dict(**at, context=dict(includeDeclaration=True)))
        assert len(refs) == 2, refs
        rename = owner.send("textDocument/rename", dict(**at, newName="doubleValue"))
        assert len(rename["changes"][doc["uri"]]) == 2, rename
        hints = owner.send("textDocument/inlayHint", dict(textDocument=doc, range=dict(start=dict(line=0,character=0), end=dict(line=6,character=0))))
        print("fork" if fork else "official", "references", len(refs), "rename OK, hints", [h["label"] for h in hints], flush=True)
        if fork:
            param = dict(textDocument=doc,position=dict(line=1,character=36))
            edits = native.send("textDocument/rename",dict(**param,newName="amount"))
            assert len(edits["changes"][doc["uri"]]) == 3, edits
        if "--analyzer" in launcher or env.get("BLOOD_ANALYZER") == "1":
            ownership = """namespace example
pub struct Inbox { pub messages: Vec<str>, pub reads: u64 }

pub fn mark(mut inbox: Inbox) {
    inbox.reads += 1
}

pub fn peek(inbox: Inbox) -> Option<view str> from { inbox } {
    inbox.messages.get_view(0)
}
pub fn main() -> u8 { 0 }
"""
            native.send("textDocument/didChange",dict(textDocument=dict(**doc,version=2),contentChanges=[dict(text=ownership)]),True)
            info = native.send("textDocument/inlayHint",dict(textDocument=doc,range=dict(start=dict(line=0,character=0),end=dict(line=11,character=0))))
            labels = " ".join(i["label"] for i in info)
            assert "may change inbox.reads" in labels and "may borrow inbox" in labels, info
            print("ownership OK", flush=True)
        updated = text.replace("twice(2)", "twi")
        owner.send("textDocument/didChange",dict(textDocument=dict(**doc, version=3),contentChanges=[dict(text=updated)]),True)
        items = owner.send("textDocument/completion",dict(textDocument=doc,position=dict(line=3,character=19)))
        if isinstance(items,dict):
            items = items["items"]
        assert any(item["label"]=="twice" for item in items), str(items)[:300]
        print("completion OK", flush=True)
    finally:
        helper.close()
        native.close()


if __name__ == "__main__":
    path = Path(sys.argv[1]).resolve(strict=True) if len(sys.argv)>1 else None
    for selected in (False, True):
        with tempfile.TemporaryDirectory() as work:
            root = Path(work)
            (root/"example").mkdir()
            (root/"workspace.blood").write_text('Workspace { members: ["example"] }\n')
            (root/"example/package.blood").write_text('Package { name: "example", entry: "example.main" }\n')
            env = dict(os.environ)
            env.pop(SWITCH,None)
            env.pop("BLOOD_ANALYZER", None)
            if selected:
                if path:
                    env[SWITCH] = str(path)
                else:
                    env["BLOOD_ANALYZER"] = "1"
            compare(root,env,["node",BASE/"compiler.cjs"],["node",BASE/"tools.cjs"])
