"""Live stdio contract test with Blood 0.0.19 and GDB on Linux."""
from pathlib import Path
import subprocess, json, tempfile, sys, time

with tempfile.TemporaryDirectory() as work:
    root = Path(work)
    pkg = root / 'example'
    pkg.mkdir()
    (root/'workspace.blood').write_text('Workspace { members: ["example"] }\n')
    (pkg/'package.blood').write_text('Package { name: "example", entry: "example.main" }\n')
    source = pkg/'main.blood'
    text = '''namespace example
pub fn answer() -> u8 { 42 }
pub fn main() -> u8 {
    let result = 21
    result + 1
}
test "returns answer" {
    assert answer() == 42
}
'''
    source.write_text(text)
    server = Path(sys.argv[1] if len(sys.argv)>1 else 'tools.cjs').resolve()
    args = ['node','-e',server.read_text()] if 'zed-blood' in str(server) else ['node',str(server)]
    p = subprocess.Popen(args,cwd=root,stdin=-1,stdout=-1)
    def send(**data):
        msg = json.dumps(dict(jsonrpc="2.0",**data)).encode()
        p.stdin.write(b"Content-Length: %d\r\n\r\n"%len(msg)+msg)
        p.stdin.flush()
    def read():
        header = p.stdout.readline()
        assert header, p.poll()
        size = int(header.split(b':')[1])
        assert p.stdout.readline() == b'\r\n'
        return json.loads(p.stdout.read(size))
    try:
        send(method='initialize',params=dict(rootUri=root.as_uri(),capabilities={}),id=1)
        assert read()['result']['capabilities']['callHierarchyProvider']
        send(method='initialized',params={})
        doc = dict(uri=source.as_uri())
        send(method='textDocument/didOpen',params=dict(textDocument=dict(**doc,languageId='blood',version=1,text=text)))
        send(method='textDocument/didSave',params=dict(textDocument=doc))
        assert not read()['params']['diagnostics']
        assert read()['params']['diagnostics'][0]['code']=='unwired_export'
        print('lint OK',flush=True)
        other = pkg/'other.blood'
        for change in ['first','second',None]:
            if change:
                other.write_text('namespace example\npub fn '+change+'() -> u8 { 1 }')
            else:
                other.unlink()
            for attempt in range(40):
                time.sleep(.1)
                send(method='textDocument/completion',params=dict(textDocument=doc,position=dict(line=0,character=0)),id=2)
                labels={i['label'] for i in read()['result']['items']}
                if labels.intersection({'first','second'})==({change} if change else set()):
                    break
            else:
                raise AssertionError(change)
        print('file create/change/delete OK',flush=True)
        if '--debug' in sys.argv:
            send(method='workspace/executeCommand',params=dict(command='blood.debug',arguments=[doc['uri'],4]),id=3)
            choices=['Debug','Step over','Stop']
            while True:
                data=read()
                if data.get('id')==3:
                    assert 'error' not in data, data
                    assert not choices,choices
                    break
                print(data['params']['message'][-420:],flush=True)
                if data['method']=='window/showMessageRequest':
                    choice=choices.pop(0)
                    assert any(a['title']==choice for a in data['params']['actions'])
                    send(id=data['id'],result=dict(title=choice))
        send(method='shutdown',id=4,params=None)
        assert read()['result'] is None
        send(method='exit')
        assert p.wait(timeout=5)==0
    finally:
        if p.poll() is None:
            p.kill()
            p.wait()
