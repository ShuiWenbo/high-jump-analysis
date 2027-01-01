// Static builds keep the video, analysis and revisions in this browser.
const urls = new Map<string, string>(),
  demos = new Map<string, any>(),
  jobs = new Map<string, any>();
export function media(id: string, smooth = false) {
  if (id.startsWith("demo-"))
    return "./demo/" + id.slice(5) + (smooth ? "-90" : "") + ".mp4";
  return (
    urls.get(id + (smooth ? "-90" : "")) ??
    "/api/clips/" + id + (smooth ? "/smooth?v=90" : "/video")
  );
}
function remember(id: string, file: Blob) {
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(file));
}
async function db(action: "get" | "put" | "getAll", key?: any): Promise<any> {
  return new Promise((ok, no) => {
    const req = indexedDB.open("yuexi", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("records", { keyPath: "id" });
    req.onerror = () => no(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction(
        "records",
        action === "put" ? "readwrite" : "readonly",
      );
      const store = tx.objectStore("records");
      const q = action === "getAll" ? store.getAll() : store[action](key);
      tx.oncomplete = () => {
        req.result.close();
        ok(q.result);
      };
      tx.onabort = () => no(tx.error);
    };
  });
}
const info = ({ result, file, ...clip }: any) => clip;
async function load(id: string) {
  if (id.startsWith("demo-")) {
    if (!demos.has(id)) {
      const { config, result } = await (
        await fetch("./demo/" + id.slice(5) + ".json")
      ).json();
      demos.set(id, {
        id,
        name: "技术" + id.slice(5) + ".mp4",
        fps: 30,
        duration: result.frames.length / 30,
        config: JSON.stringify(config),
        status: "done",
        result,
      });
    }
    return demos.get(id);
  }
  const c = jobs.get(id) ?? (await db("get", id));
  if (!c) throw Error("未找到本机记录");
  remember(id, c.file);
  return c;
}
export async function client(path: string, opts?: RequestInit) {
  const [route, query] = path.split("?"),
    [, id, action] = route.split("/");
  const params = new URLSearchParams(query);
  if (!id) {
    if (opts?.method !== "POST")
      return [
        ...(await db("getAll"))
          .filter((c: any) => !jobs.has(c.id))
          .map((c: any) => {
            remember(c.id, c.file);
            return info(c);
          }),
        ...Array.from(jobs.values(), info),
      ].sort((a, b) => b.created.localeCompare(a.created));
    const file = (opts.body as FormData).get("file") as File;
    const key = "web-" + crypto.randomUUID();
    remember(key, file);
    const { metadata } = await import("./online");
    const meta = await metadata(file, media(key));
    const c = {
      ...meta,
      file,
      id: key,
      name: file.name,
      status: "ready",
      created: new Date().toISOString().slice(0, -1),
    };
    await db("put", c);
    return info(c);
  }
  const c = await load(id);
  if (!action) return info(c);
  if (action === "result") return c.result;
  const body = opts?.body ? JSON.parse(String(opts.body)) : null;
  if (action === "analyze") {
    const demo = id.startsWith("demo-");
    const file = demo ? await (await fetch(media(id))).blob() : c.file;
    const key = c.status === "done" ? "web-" + crypto.randomUUID() : id;
    const job = {
      ...c,
      file,
      id: key,
      config: JSON.stringify(body),
      created: new Date().toISOString().slice(0, -1),
      result: null,
      status: "processing",
      progress: 1,
      error: "",
    };
    remember(key, file);
    jobs.set(key, job);
    const { analyze } = await import("./online");
    void analyze(media(key), c.fps, body, (n) => (job.progress = n))
      .then((result) => {
        job.result = result;
        job.status = "done";
      })
      .catch((e) => {
        job.status = "failed";
        job.error = String(e);
      })
      .finally(async () => {
        try {
          await db("put", job);
          jobs.delete(key);
        } catch {
          job.status = "failed";
          job.error = "浏览器存储空间不足";
        }
      });
    return info(job);
  }
  if (action === "smooth") {
    if (!id.startsWith("demo-") && !urls.has(id + "-90")) {
      const { encode } = await import("./online");
      remember(
        id + "-90",
        c.fps === 90 ? c.file : await encode(media(id), c.fps, c.duration),
      );
    }
    return { fps: 90 };
  }
  if (action === "events") {
    if (
      body.some(
        (n: number, i: number) =>
          n < 0 || n >= c.result.frames.length || (i && n <= body[i - 1]),
      )
    )
      throw Error("阶段必须按顺序排列");
    Object.assign(c.result, {
      events: body,
      leg: params.get("leg"),
      confirmed: params.get("confirmed") === "true",
    });
  } else if (action === "contact") {
    const edits = (c.result.contactEdits ??= {});
    for (let k = body.start; k <= body.end; k++) {
      const key = k + "-" + body.side;
      if (body.mode === "auto") delete edits[key];
      else edits[key] = body.mode;
    }
  }
  if (!id.startsWith("demo-")) await db("put", c);
  return action === "events" ? body : c.result.contactEdits;
}
