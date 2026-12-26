import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, expect, test } from "vitest";
import { cli, commit, git, readText, repo, temporaryFolder, write } from "./fixture.js";

const servers: Server[] = [];
afterAll(() => servers.forEach((server) => server.close()));

interface Comment {
  id: number;
  body: string;
  user: { type: string };
  author_association: string;
}

/** The part of GitHub's API that is used. A fork gets a token that can read but not write. */
async function github({ fork = false, comments = [] as Comment[], author = { type: "Bot", association: "NONE" } } = {}) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    let data = "";
    request.on("data", (chunk) => (data += chunk));
    request.on("end", () => {
      const { method, url = "" } = request;
      requests.push(`${method} ${url.split("?")[0]}`);
      const reply = (status: number, body: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      };
      if (method === "GET") return reply(200, comments);
      if (fork) return reply(403, { message: "Resource not accessible by integration" });
      const { body } = JSON.parse(data) as { body: string };
      if (method === "POST") {
        comments.push({ id: comments.length + 1, body, user: { type: author.type }, author_association: author.association });
        return reply(201, comments.at(-1));
      }
      const comment = comments.find(({ id }) => url.endsWith(`/comments/${id}`))!;
      comment.body = body;
      return reply(200, comment);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, comments, requests };
}

const order = (name: string): { "order.ts": string } => ({ "order.ts": `export interface Order {\n  ${name}: string;\n}\nuse(order.${name});\n` });
const docs = { "docs.md": "Send `customerId`.\n", "run.sh": "echo $CUSTOMER_ID\n" };

function pullRequest() {
  const dir = repo({ ...order("customerId"), ...docs }, order("clientId"));
  const events = temporaryFolder();
  const push = async (url: string, more: NodeJS.ProcessEnv = {}, base = git(dir, "rev-parse", "main")) => {
    const shas = { base: { sha: base }, head: { sha: git(dir, "rev-parse", "HEAD") } };
    write(events, { "event.json": JSON.stringify({ pull_request: { number: 7, ...shas } }), "summary.md": "" });
    const result = await cli(["--format", "github"], dir, {
      GITHUB_API_URL: url,
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_EVENT_PATH: path.join(events, "event.json"),
      GITHUB_REPOSITORY: "me/app",
      GITHUB_STEP_SUMMARY: path.join(events, "summary.md"),
      GITHUB_TOKEN: "token",
      ...more,
    });
    return { ...result, summary: readText(path.join(events, "summary.md")) };
  };
  return { dir, push };
}

test.for([
  ["the job's own token", { type: "Bot", association: "NONE" }],
  ["a personal token", { type: "User", association: "MEMBER" }],
] as const)("F12: three pushes with %s leave one comment, which is up to date", async ([, author]) => {
  const outsider = { id: 99, body: "<!-- rename-leftovers -->\nnot yours", user: { type: "User" }, author_association: "NONE" };
  const { url, comments } = await github({ comments: [outsider], author });
  const { dir, push } = pullRequest();
  expect((await push(url)).code).toBe(0);
  expect(comments).toHaveLength(2);
  expect(comments[1]!.body).toContain("- `docs.md:1` `customerId` → `clientId`<br>");
  expect(comments[1]!.body).toContain("- `run.sh:1` `CUSTOMER_ID` → `CLIENT_ID`<br>");

  write(dir, { "docs.md": "Send `clientId`.\n" });
  commit(dir, "second");
  await push(url);
  expect(comments[1]!.body).not.toContain("docs.md");
  expect(comments[1]!.body).toContain("1 likely leftover in 1 file.");
  write(dir, { "run.sh": "echo $CLIENT_ID\n" });
  commit(dir, "third: the last one");
  await push(url);
  expect(comments).toHaveLength(2);
  expect(comments[1]!.body).toContain("1 rename found, no likely leftovers.");
  expect(comments[0]!.body).toBe(outsider.body);
});

test("F12: a pull request from a fork still shows the result in the job summary", async () => {
  const { url, comments, requests } = await github({ fork: true });
  const { code, stdout, summary } = await pullRequest().push(url);
  expect(code).toBe(0);
  expect(requests).toContain("POST /repos/me/app/issues/7/comments");
  expect(comments).toEqual([]);
  expect(summary).toContain("- `docs.md:1` `customerId` → `clientId`<br>");
  expect(stdout).toContain("this job may not write comments");
});

test("no comment is made when nothing is left over, or without a token", async () => {
  const { url, comments, requests } = await github();
  const { dir, push } = pullRequest();
  expect((await push(url, { GITHUB_TOKEN: "" })).summary).toContain("2 likely leftovers");
  expect(requests).toEqual([]);
  write(dir, { "docs.md": "Send `clientId`.\n", "run.sh": "echo $CLIENT_ID\n" });
  commit(dir, "complete");
  expect((await push(url)).summary).toContain("no likely leftovers");
  expect(comments).toEqual([]);
});

test("a check that cannot finish corrects the older comment", async () => {
  const { url, comments } = await github();
  const { push } = pullRequest();
  await push(url);
  const { code, summary } = await push(url, {}, "0".repeat(40));
  expect(code).toBe(2);
  expect(summary).toContain("could not finish");
  expect(comments).toHaveLength(1);
  expect(comments[0]!.body).toContain("could not finish");
});

test("pull_request_target is refused", async () => {
  const { url, requests } = await github();
  const { code, stderr } = await pullRequest().push(url, { GITHUB_EVENT_NAME: "pull_request_target" });
  expect(code).toBe(2);
  expect(stderr).toContain('Use the "pull_request" trigger');
  expect(requests).toEqual([]);
});
