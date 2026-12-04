import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { semgrepAnalyzer } from "./semgrep.js";

// The shipped rules against the real Semgrep: every rule finds what it is
// for and stays silent on the safe spelling beside it. CI's `analyzers` job
// installs the pinned Semgrep and sets OCRA_SEMGREP_E2E; elsewhere the test
// runs where semgrep is installed.
const REQUIRED = process.env.OCRA_SEMGREP_E2E === "1";

function installed(): boolean {
  try {
    execFileSync("semgrep", ["--version"], {
      stdio: "ignore",
      env: { PATH: process.env.PATH, SEMGREP_ENABLE_VERSION_CHECK: "0" },
    });
    return true;
  } catch {
    return false;
  }
}

// `!` at the start of a line: a rule must report it; the marker is not part of the file.
const SAMPLES: Record<string, { rule: string; text: string }[]> = {
  "sample.ts": [
    {
      rule: "ocra.javascript.command-injection",
      text: `
import { exec, execFile, execSync } from "node:child_process";
import * as cp from "child_process";
export function run(name: string, re: RegExp, db: { exec(sql: string): void }) {
!  exec(\`ls \${name}\`);
!  execSync("ls " + name);
!  cp.exec(name);
  exec("ls -la");
  execFile("ls", [name]);
  re.exec(name);
  db.exec(name);
}`,
    },
    {
      rule: "ocra.javascript.spawn-shell",
      text: `
import { spawn } from "node:child_process";
export function run(name: string) {
!  spawn("ls", [name], { shell: true });
  spawn("ls", [name], { shell: false });
  spawn("ls", [name]);
}`,
    },
    {
      rule: "ocra.javascript.eval",
      text: `
export function run(code: string) {
!  eval(code);
!  new Function("a", code);
  eval("1 + 1");
  setTimeout(() => run(code), 10);
}`,
    },
    {
      rule: "ocra.javascript.sql-string",
      text: `
export function run(db: any, log: any, name: string) {
!  db.query(\`SELECT * FROM users WHERE name = '\${name}'\`);
!  db.execute("DELETE FROM users WHERE id = " + name);
  db.query("SELECT * FROM users WHERE name = ?", [name]);
  db.query(\`SELECT * FROM users WHERE id = 1\`);
  log.get(\`user \${name}\`);
  cache.run("update " + name);
}`,
    },
    {
      rule: "ocra.javascript.html-sink",
      text: `
export function run(el: HTMLElement, html: string) {
!  el.innerHTML = html;
!  el.insertAdjacentHTML("beforeend", html);
!  document.write(html);
  el.innerHTML = "";
  el.textContent = html;
}`,
    },
    {
      rule: "ocra.javascript.tls-verification-off",
      text: `
export function run() {
!  const agent = new Agent({ rejectUnauthorized: false });
!  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  return new Agent({ rejectUnauthorized: true, agent });
}`,
    },
    {
      rule: "ocra.javascript.weak-hash",
      text: `
import crypto, { createHash } from "node:crypto";
export function run(data: string, key: string) {
!  createHash("md5").update(data);
!  crypto.createHmac("sha1", key);
  createHash("sha256").update(data);
}`,
    },
    {
      rule: "ocra.javascript.jwt-unverified",
      text: `
import jwt from "jsonwebtoken";
export function run(token: string, key: string) {
!  jwt.verify(token, key, { algorithms: ["HS256", "none"] });
!  jwt.verify(token, key, { ignoreExpiration: true });
  jwt.verify(token, key, { algorithms: ["HS256"] });
}`,
    },
  ],
  "sample.tsx": [
    {
      rule: "ocra.javascript.html-sink",
      text: `
!export const Raw = ({ html }: { html: string }) => <div dangerouslySetInnerHTML={{ __html: html }} />;
export const Text = ({ html }: { html: string }) => <div>{html}</div>;`,
    },
  ],
  "sample.py": [
    {
      rule: "ocra.python.command-injection",
      text: `
import os, subprocess
def run(name):
!    subprocess.run("ls " + name, shell=True)
!    os.system(f"ls {name}")
    subprocess.run(["ls", name])
    subprocess.run("ls -la", shell=True)`,
    },
    {
      rule: "ocra.python.eval",
      text: `
def run(code):
!    eval(code)
!    exec(code)
    eval("1 + 1")`,
    },
    {
      rule: "ocra.python.unsafe-deserialization",
      text: `
import pickle, yaml
def run(data):
!    pickle.loads(data)
!    yaml.load(data)
!    yaml.load(data, Loader=yaml.Loader)
    yaml.safe_load(data)
    yaml.load(data, Loader=yaml.SafeLoader)`,
    },
    {
      rule: "ocra.python.sql-string",
      text: `
def run(cur, log, name):
!    cur.execute(f"SELECT * FROM users WHERE name = '{name}'")
!    cur.execute("SELECT * FROM users WHERE name = '%s'" % name)
!    cur.execute("SELECT * FROM users WHERE name = " + name)
!    cur.execute("SELECT * FROM users WHERE name = {}".format(name))
    cur.execute("SELECT * FROM users WHERE name = %s", (name,))
    log.execute(f"hello {name}")`,
    },
    {
      rule: "ocra.python.tls-verification-off",
      text: `
import requests
def run(url):
!    requests.get(url, verify=False)
    requests.get(url)`,
    },
    {
      rule: "ocra.python.weak-hash",
      text: `
import hashlib
def run(data):
!    hashlib.md5(data)
!    hashlib.new("sha1", data)
    hashlib.sha256(data)`,
    },
    {
      rule: "ocra.python.debug-server",
      text: `
def run(app):
!    app.run(host="0.0.0.0", debug=True)
    app.run(host="127.0.0.1")`,
    },
  ],
  "sample.go": [
    {
      rule: "ocra.go.command-injection",
      text: `
package main
import (
	"context"
	"os/exec"
)
func run(ctx context.Context, name string) {
!	exec.Command("sh", "-c", "ls "+name)
!	exec.CommandContext(ctx, "/bin/bash", "-c", name)
	exec.Command("ls", name)
	exec.Command("sh", "-c", "ls -la")
}`,
    },
    {
      rule: "ocra.go.sql-string",
      text: `
package main
import (
	"context"
	"database/sql"
	"fmt"
)
func run(ctx context.Context, db *sql.DB, name string) {
!	db.Query(fmt.Sprintf("SELECT * FROM users WHERE name = '%s'", name))
!	db.ExecContext(ctx, "DELETE FROM users WHERE name = "+name)
	db.Query("SELECT * FROM users WHERE name = $1", name)
}`,
    },
    {
      rule: "ocra.go.tls-verification-off",
      text: `
package main
import "crypto/tls"
func run() {
!	_ = &tls.Config{InsecureSkipVerify: true}
	_ = &tls.Config{MinVersion: tls.VersionTLS12}
}`,
    },
    {
      rule: "ocra.go.weak-hash",
      text: `
package main
import (
	"crypto/md5"
	"crypto/sha1"
	"crypto/sha256"
)
func run(data []byte) {
!	md5.New()
!	sha1.Sum(data)
	sha256.New()
}`,
    },
  ],
  "Sample.java": [
    {
      rule: "ocra.java.command-injection",
      text: `
class Sample {
  void run(String name) throws Exception {
!    Runtime.getRuntime().exec("ls " + name);
!    new ProcessBuilder("sh", "-c", name).start();
    Runtime.getRuntime().exec(new String[] {"ls", name});
    new ProcessBuilder("ls", name).start();
  }
}`,
    },
    {
      rule: "ocra.java.sql-string",
      text: `
import java.sql.*;
class Sample {
  void run(Connection c, Statement s, String name) throws Exception {
!    s.executeQuery("SELECT * FROM users WHERE name = '" + name + "'");
!    c.prepareStatement(String.format("SELECT * FROM users WHERE name = '%s'", name));
    c.prepareStatement("SELECT * FROM users WHERE name = ?");
    log.update("user " + name);
  }
}`,
    },
    {
      rule: "ocra.java.unsafe-deserialization",
      text: `
import java.io.*;
class Sample {
  Object run(InputStream in) throws Exception {
!    return new ObjectInputStream(in).readObject();
  }
}`,
    },
    {
      rule: "ocra.java.weak-hash",
      text: `
import java.security.MessageDigest;
class Sample {
  void run() throws Exception {
!    MessageDigest.getInstance("MD5");
!    MessageDigest.getInstance("SHA-1");
    MessageDigest.getInstance("SHA-256");
  }
}`,
    },
  ],
};

const cases = Object.entries(SAMPLES).flatMap(([name, samples]) =>
  samples.map((sample, n) => {
    const lines = sample.text.trimStart().split("\n");
    return {
      rule: sample.rule,
      path: `${sample.rule}/${n}/${name}`,
      text: `${lines.map((line) => line.replace(/^!/, "")).join("\n")}\n`,
      expected: lines.flatMap((line, i) => (line.startsWith("!") ? [i + 1] : [])),
    };
  }),
);

describe.skipIf(!REQUIRED && !installed())("the shipped Semgrep rules", () => {
  it("report each unsafe line of their samples and no safe one", { timeout: 120_000 }, async () => {
    const analyzer = semgrepAnalyzer({ env: process.env });
    const log = await analyzer.analyze(cases, new AbortController().signal);
    const [run] = log.runs;
    expect(run?.tool.driver.name).toBe("Semgrep OSS");
    const reported = new Map<string, Set<number>>();
    for (const result of run?.results ?? []) {
      const at = result.locations?.[0]?.physicalLocation;
      const key = `${at?.artifactLocation?.uri} ${result.ruleId}`;
      reported.set(key, (reported.get(key) ?? new Set()).add(at?.region?.startLine ?? 0));
    }
    expect(
      Object.fromEntries(
        [...reported].map(([key, lines]) => [key, [...lines].sort((a, b) => a - b)]),
      ),
    ).toEqual(Object.fromEntries(cases.map((c) => [`${c.path} ${c.rule}`, c.expected])));
  });
});
