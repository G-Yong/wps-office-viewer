import * as assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as path from "node:path";
import test from "node:test";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import {
  expandEnvironmentVariables,
  formatWindowsCommand,
  quoteWindowsArgument,
  splitWindowsCommandLine,
} from "../commandLine";
import type { RegistryReadResult, RegistryReader } from "../winRegistry";
import { parseRegQueryDefaultOutput } from "../winRegistry";
import type { LaunchStatus, WpsLaunchPlan } from "../wpsDiscovery";
import { resolveWpsLaunchPlan } from "../wpsDiscovery";
import type { SpawnFunction } from "../wpsProcess";
import { launchWpsProcess } from "../wpsProcess";

class FakeRegistry implements RegistryReader {
  constructor(private readonly values: ReadonlyMap<string, string>) {}

  async readDefault(key: string): Promise<RegistryReadResult> {
    const value = this.values.get(key);
    return value === undefined
      ? { ok: false, reason: "not-found", message: "not found" }
      : { ok: true, value };
  }
}

function registry(entries: Record<string, string>): FakeRegistry {
  return new FakeRegistry(new Map(Object.entries(entries)));
}

test("splitWindowsCommandLine respects quotes, backslashes and tabs", () => {
  assert.deepEqual(
    splitWindowsCommandLine('"D:\\Program Files\\WPS Office\\office6\\wps.exe" /prometheus /et "%1"'),
    ["D:\\Program Files\\WPS Office\\office6\\wps.exe", "/prometheus", "/et", "%1"]
  );
  assert.deepEqual(splitWindowsCommandLine("a\\\"b c"), ['a"b', "c"]);
  assert.deepEqual(splitWindowsCommandLine('"" "a b" c\\d'), ["", "a b", "c\\d"]);
  assert.deepEqual(splitWindowsCommandLine("one\ttwo"), ["one", "two"]);
});

test("formatWindowsCommand quotes paths with spaces and round-trips", () => {
  const exe = "D:\\Program Files\\WPS Office\\wps.exe";
  const args = ["/et", "C:\\票据\\a b & c.xlsx"];
  const command = formatWindowsCommand(exe, args);
  assert.deepEqual(splitWindowsCommandLine(command), [exe, ...args]);
  for (const value of ['a"b', "trailing\\", "a b\\", ""]) {
    assert.equal(splitWindowsCommandLine(quoteWindowsArgument(value))[0], value);
  }
});

test("expandEnvironmentVariables leaves unknown placeholders untouched", () => {
  assert.equal(
    expandEnvironmentVariables('"%LOCALAPPDATA%\\Kingsoft\\WPS Office\\%1"', {
      LOCALAPPDATA: "D:\\Users\\me\\AppData\\Local",
    }),
    '"D:\\Users\\me\\AppData\\Local\\Kingsoft\\WPS Office\\%1"'
  );
});

test("parseRegQueryDefaultOutput reads the default REG_SZ value", () => {
  const output =
    "\r\nHKEY_CLASSES_ROOT\\ET.Xls.6\\shell\\open\\command\r\n" +
    '    (Default)    REG_SZ    "D:\\WPS Office\\office6\\wps.exe" /prometheus /et "%1"\r\n\r\n';
  assert.equal(
    parseRegQueryDefaultOutput(output),
    '"D:\\WPS Office\\office6\\wps.exe" /prometheus /et "%1"'
  );
  assert.equal(parseRegQueryDefaultOutput("no default value here"), undefined);
});

test("registry association discovers WPS and uses its official command", async () => {
  const exe = "D:\\Apps\\WPS Office\\office6\\wps.exe";
  const file = "D:\\票据\\2026年12月.xlsx";
  const fake = registry({
    "HKCR\\.xlsx": "ET.Xlsx.6",
    "HKCR\\ET.Xlsx.6\\shell\\open\\command": `"${exe}" /prometheus /et "%1"`,
  });

  const result = await resolveWpsLaunchPlan(file, {
    configuredPath: "",
    platform: "win32",
    env: {},
    registry: fake,
    fileExists: (candidate) => candidate === exe || candidate === file,
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.plan.source, "registry-association");
    assert.equal(result.plan.executable, exe);
    assert.deepEqual(result.plan.args, ["/prometheus", "/et", file]);
    assert.equal(result.plan.office6, path.dirname(exe));
    assert.match(result.plan.description, /ET\.Xlsx\.6/);
  }
});

test("known WPS ProgID still works when the default handler is another app", async () => {
  const exe = "D:\\Apps\\WPS Office\\office6\\wps.exe";
  const file = "D:\\票据\\report.docx";
  const fake = registry({
    "HKCR\\.docx": "Word.Document.12",
    "HKCR\\WPS.Docx.6\\shell\\open\\command": `"${exe}" /prometheus /wps "%1"`,
  });

  const result = await resolveWpsLaunchPlan(file, {
    configuredPath: "",
    platform: "win32",
    env: {},
    registry: fake,
    fileExists: (candidate) => candidate === exe || candidate === file,
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.plan.source, "registry-association");
    assert.deepEqual(result.plan.args, ["/prometheus", "/wps", file]);
  }
});

test("configured office6 path takes precedence and uses official switches", async () => {
  const office6 = "D:\\Tools\\WPS\\office6";
  const exe = path.join(office6, "wps.exe");
  const file = "D:\\票据\\book.xlsx";
  const result = await resolveWpsLaunchPlan(file, {
    configuredPath: `"${office6}"`,
    platform: "win32",
    env: {},
    registry: registry({}),
    fileExists: (candidate) => candidate === exe || candidate === file,
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.plan.source, "configured-path");
    assert.deepEqual(result.plan.args, ["/prometheus", "/et", file]);
  }
});

test("invalid configured path is reported and registry discovery is still used", async () => {
  const exe = "D:\\Apps\\WPS Office\\office6\\wps.exe";
  const file = "D:\\票据\\2026年12月.xlsx";
  const fake = registry({
    "HKCR\\.xlsx": "ET.Xlsx.6",
    "HKCR\\ET.Xlsx.6\\shell\\open\\command": `"${exe}" /prometheus /et "%1"`,
  });

  const result = await resolveWpsLaunchPlan(file, {
    configuredPath: "C:\\已经卸载的旧版本\\office6",
    platform: "win32",
    env: {},
    registry: fake,
    fileExists: (candidate) => candidate === exe || candidate === file,
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.plan.source, "registry-association");
    assert.ok(result.notes.some((note) => note.includes("手动配置") && note.includes("无效")));
  }
});

test("registry App Paths is the second fallback and handles unquoted paths with spaces", async () => {
  const exe = "D:\\Apps\\WPS Office\\office6\\wps.exe";
  const file = "D:\\票据\\letter.docx";
  const fake = registry({
    "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\wps.exe": exe,
  });

  const result = await resolveWpsLaunchPlan(file, {
    configuredPath: "",
    platform: "win32",
    env: {},
    registry: fake,
    fileExists: (candidate) => candidate === exe || candidate === file,
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.plan.source, "registry-app-path");
    assert.equal(result.plan.executable, exe);
    assert.deepEqual(result.plan.args, ["/prometheus", "/wps", file]);
  }
});

test("missing WPS returns an actionable failure with diagnostics", async () => {
  const file = "D:\\票据\\missing.xls";
  const result = await resolveWpsLaunchPlan(file, {
    configuredPath: "",
    platform: "win32",
    env: {},
    registry: registry({}),
    fileExists: (candidate) => candidate === file,
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.match(result.message, /未找到可用的 WPS/);
    assert.ok(result.details.length > 0);
  }
});

test("unsupported extensions and missing files fail before touching the registry", async () => {
  const fake = registry({});
  const unsupported = await resolveWpsLaunchPlan("D:\\票据\\a.txt", {
    configuredPath: "",
    platform: "win32",
    env: {},
    registry: fake,
    fileExists: () => true,
  });
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) {
    assert.match(unsupported.message, /不支持的文件类型/);
  }

  const missing = await resolveWpsLaunchPlan("D:\\票据\\missing.xlsx", {
    configuredPath: "",
    platform: "win32",
    env: {},
    registry: fake,
    fileExists: () => false,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) {
    assert.match(missing.message, /文件不存在/);
  }
});

const samplePlan: WpsLaunchPlan = {
  executable: "D:\\Apps\\WPS Office\\office6\\wps.exe",
  args: ["/prometheus", "/et", "D:\\票据\\book.xlsx"],
  source: "registry-association",
  office6: "D:\\Apps\\WPS Office\\office6",
  description: "注册表文件关联（ET.Xlsx.6）",
};

class FakeChild extends EventEmitter {
  pid: number | undefined = 4242;
  unref(): void {}
}

test("launch reports started on spawn and later reports a non-zero exit", async () => {
  const child = new FakeChild();
  const statuses: LaunchStatus[] = [];
  let captured: { exe: string; args: readonly string[]; options: SpawnOptions } | undefined;
  const fakeSpawn: SpawnFunction = (exe, args, options) => {
    captured = { exe, args, options };
    return child as unknown as ChildProcess;
  };

  const pending = launchWpsProcess(samplePlan, { spawn: fakeSpawn, onStatus: (s) => statuses.push(s) });
  assert.deepEqual(statuses.map((s) => s.state), ["launching"]);

  child.emit("spawn");
  const result = await pending;
  assert.equal(result.state, "started");
  assert.match(result.message, /4242/);
  assert.deepEqual(statuses.map((s) => s.state), ["launching", "started"]);
  assert.equal(captured?.exe, samplePlan.executable);
  assert.deepEqual(captured?.args, samplePlan.args);
  assert.equal(captured?.options.detached, true);
  assert.equal(captured?.options.stdio, "ignore");

  child.emit("exit", 1, null);
  assert.equal(statuses.at(-1)?.state, "failed");
  assert.match(statuses.at(-1)?.message ?? "", /退出码 1/);
});

test("launch reports spawn errors with their real code", async () => {
  const child = new FakeChild();
  child.pid = undefined;
  const pending = launchWpsProcess(samplePlan, {
    spawn: (() => child as unknown as ChildProcess) as SpawnFunction,
  });
  child.emit("error", Object.assign(new Error("spawn wps.exe ENOENT"), { code: "ENOENT" }));
  const result = await pending;
  assert.equal(result.state, "failed");
  assert.match(result.message, /找不到可执行文件/);
  assert.ok(result.message.includes(samplePlan.executable));
});

test("a zero exit after spawn is reported as a completed hand-off", async () => {
  const child = new FakeChild();
  const statuses: LaunchStatus[] = [];
  const pending = launchWpsProcess(samplePlan, {
    spawn: (() => child as unknown as ChildProcess) as SpawnFunction,
    onStatus: (s) => statuses.push(s),
  });
  child.emit("spawn");
  await pending;
  child.emit("exit", 0, null);
  assert.equal(statuses.at(-1)?.state, "completed");
  assert.match(statuses.at(-1)?.message ?? "", /打开请求已交给 WPS/);
});

test("launch reports a spawn timeout and synchronous spawn exceptions", async () => {
  const child = new FakeChild();
  const timedOut = await launchWpsProcess(samplePlan, {
    spawn: (() => child as unknown as ChildProcess) as SpawnFunction,
    spawnTimeoutMs: 20,
  });
  assert.equal(timedOut.state, "failed");
  assert.match(timedOut.message, /超时/);

  const denied = await launchWpsProcess(samplePlan, {
    spawn: () => {
      throw Object.assign(new Error("permission denied"), { code: "EACCES" });
    },
  });
  assert.equal(denied.state, "failed");
  assert.match(denied.message, /没有权限执行/);
});
