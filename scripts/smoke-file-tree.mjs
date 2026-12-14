import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";

const [exe, repository] = process.argv.slice(2);
assert(exe && repository, "Usage: node smoke-file-tree.mjs <exe> <GDesk checkout>");
const tracked = execFileSync("git", ["-C", resolve(repository), "ls-files", "--cached", "--deduplicate", "-z"], { encoding:"utf8", windowsHide:true }).split("\0").filter(Boolean).length;
const expectedCount = (tracked > 10000 ? "10000+" : String(tracked)) + " 个跟踪文件";
const profile = await mkdtemp(join(tmpdir(), "repo-berth-file-tree-"));
await mkdir(join(profile,"local"));
const server = createServer();
await new Promise((r) => server.listen(0,"127.0.0.1",r));
const port = server.address().port;
await new Promise(r=>server.close(r));
const address = "http://127.0.0.1:"+port;
const child = spawn(resolve(exe), ["--devtools-port="+port], {
  cwd: resolve("."), env: { ...process.env, APPDATA: profile, LOCALAPPDATA: join(profile,"local"), GH_CONFIG_DIR: join(profile,"gh") },
  windowsHide: true, stdio: "ignore",
});
let socket;
const delay = (ms) => new Promise(r=>setTimeout(r,ms));
async function until(task, what) {
  for (let i=0;i<120;i++) {
    if (child.exitCode !== null) throw new Error("App exited: "+child.exitCode);
    const value=await task();
    if(value) return value;
    await delay(125);
  }
  throw new Error("Timed out waiting for "+what);
}
try {
  const target=await until(async()=>{
    try { return (await (await fetch(address+"/json/list")).json()).find(t=>t.url==="http://wails.localhost/"); }
    catch { return null; }
  },"WebView");
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j});
  let seq=0;
  const pending=new Map();
  socket.onmessage=(e)=>{
    const m=JSON.parse(e.data);
    const callback=pending.get(m.id);
    if(callback){pending.delete(m.id);callback(m)}
  };
  const evalJS=(expression)=>new Promise((done,fail)=>{
    const id=++seq;
    const timer=setTimeout(()=>fail(new Error("CDP evaluation timeout")),10000);
    pending.set(id,msg=>{
      clearTimeout(timer);
      const ex=msg.result?.exceptionDetails;
      if(msg.error || ex) fail(new Error(msg.error?.message || ex.exception?.description || ex.text));
      else done(msg.result?.result?.value);
    });
    socket.send(JSON.stringify({id,method:"Runtime.evaluate",params:{expression,returnByValue:true,awaitPromise:true}}));
  });
  await until(()=>evalJS("Boolean(document.querySelector('.repository-panel, .repository-list, .desktop-shell, #root>*'))"),"app shell");
  await until(()=>evalJS("(async()=>{for(const url of performance.getEntriesByType('resource').map(x=>x.name).filter(n=>n.endsWith('.js'))){try{const m=await import(url);const api=Object.values(m).find(v=>v&&typeof v.ByName==='function');if(api){window.__treeSmokeCall=api;return true}}catch{}}return false})()"),"Wails API");
  const id=await evalJS("window.__treeSmokeCall.ByName('repo-berth/internal/service.Service.ImportCheckout',"+JSON.stringify(resolve(repository))+")");
  assert(id);
  const click=(expr)=>evalJS("(()=>{const e="+expr+";if(!e)return false;e.click();return true})()");
  const folder=(path)=>"Array.from(document.querySelectorAll('.tree-folder .tree-name')).find(e=>e.title==="+JSON.stringify(path)+")";
  const containsFile=(path)=>evalJS("Array.from(document.querySelectorAll('.tree-file .file-name')).some(e=>e.title==="+JSON.stringify(path)+")");
  await until(()=>click("document.querySelector('.repository-unit > button')"),"repository picker");
  await until(()=>click("Array.from(document.querySelectorAll('.repository-row')).find(e=>/gdesk/i.test(e.textContent))"),"GDesk repository");
  await until(()=>click("Array.from(document.querySelectorAll('.file-view-toggle button')).find(e=>e.textContent.trim()==='全部')"),"All Files tab");
  await until(()=>evalJS("Boolean("+folder("apps")+")"),"root entries");
  assert.equal(await evalJS("Boolean("+folder("target")+")"),false,"ignored output in default tree");
  assert.equal(await evalJS("Boolean("+folder("apps/server")+")"),false,"initial open loaded children eagerly");
  await until(()=>evalJS("document.querySelector('.file-count')?.innerText.includes("+JSON.stringify(expectedCount)+")"),"tracked count");
  await click("document.querySelector('[aria-label=\"展开全部（前两层）\"]')");
  await until(()=>evalJS("Boolean("+folder("apps/server/src")+")"),"boundary directory");
  await until(()=>evalJS("!document.querySelector('[aria-label=\"展开全部（前两层）\"]')?.disabled"),"automatic expansion complete");
  assert.equal(await containsFile("apps/server/src/main.rs"),false,"automatic expansion exceeded depth");
  await click(folder("apps/server/src"));
  await until(()=>containsFile("apps/server/src/main.rs"),"manual deep load");
  assert.equal(await containsFile("apps/server/src/main.rs"),true);
  await click("document.querySelector('[aria-label=\"显示忽略项\"]')");
  await until(()=>evalJS("Boolean("+folder("target")+")"),"opt-in target");
  assert.equal(await evalJS("Boolean("+folder("target/debug")+")"),false,"expanded target unexpectedly");
  console.log("GDesk desktop smoke passed: initial root only, hidden build tree, tracked count, two-level bound and manual expansion.");
} finally {
  socket?.close();
  child.kill();
}
