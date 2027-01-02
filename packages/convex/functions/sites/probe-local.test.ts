// @vitest-environment node
import {afterAll, beforeAll, expect, test} from "vitest";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {createServer, type Server} from "node:https";
import {probeResolvedTlsEndpoints,probeTlsEndpoint} from "./providerNode";
import {PROBE_BODY} from "./domainRules";
let folder: string;
let key: string;
let cert: string;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(),"sites-synthetic-tls-"));
  execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","3","-subj","/CN=localhost","-addext","subjectAltName=DNS:localhost","-keyout",join(folder,"key.pem"),"-out",join(folder,"cert.pem")],{stdio:"ignore"});
  key = readFileSync(join(folder,"key.pem"),"utf8"); cert = readFileSync(join(folder,"cert.pem"),"utf8");
});
afterAll(() => {if (folder) rmSync(folder,{recursive:true,force:true});});
async function serve(handler: Parameters<typeof createServer>[1]) {
  const server = createServer({key,cert},handler);
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  return {server,port:(server.address() as {port:number}).port};
}
async function close(server: Server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
test("local trusted chain and matching SNI, rejects untrusted and wrong hostname",async () => {
  const {server,port} = await serve((_req,res) => {res.writeHead(200,{"Content-Type":"text/plain; charset=utf-8"});res.end(PROBE_BODY);});
  try {
    await expect(probeTlsEndpoint("localhost","127.0.0.1",port,cert)).resolves.toMatchObject({deploymentProbeMatched:true});
    await expect(probeTlsEndpoint("localhost","127.0.0.1",port)).rejects.toThrow();
    await expect(probeTlsEndpoint("other.localhost","127.0.0.1",port,cert)).rejects.toThrow();
  } finally {await close(server);}
});
test("rejects redirects, body overflow and marker mismatch",async () => {
  for (const [status,body,headers] of [[302,"",{location:"/other"}],[200,"x".repeat(129),{}],[200,"wrong",{}]] as const) {
    const {server,port} = await serve((_req,res) => {res.writeHead(status,{"Content-Type":"text/plain; charset=utf-8",...headers});res.end(body);});
    try {
      await expect(probeTlsEndpoint("localhost","127.0.0.1",port,cert)).rejects.toThrow();
      if (body === "wrong") {
        await expect(probeResolvedTlsEndpoints(["8.8.8.8","1.1.1.1"], ip => ip === "8.8.8.8"
          ? Promise.resolve({leafFingerprintSha256:"a".repeat(64),leafNotAfter:Date.now()+172_800_000,deploymentProbeMatched:true as const})
          : probeTlsEndpoint("localhost","127.0.0.1",port,cert))).rejects.toThrow("Wrong deployment marker");
      }
    } finally {await close(server);}
  }
});
