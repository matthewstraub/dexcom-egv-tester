import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The docs name a lot of files, and have gone stale when one was added, moved
// or deleted. When one of these fails, it's the docs that need correcting.
const root = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const FOLDERS = ["client", "drizzle", "server", "shared"];
/** Everything at the top level and in the code folders, by its path from the root. */
const files = [
  ...readdirSync(root),
  ...FOLDERS.flatMap((folder) => readdirSync(path.join(root, folder), { recursive: true }).map((file) => `${folder}/${file}`)),
];
/** Whether a path exists. A name on its own, like `session.ts`, can be in any folder. */
const exists = (name: string) => files.some((file) => file === name.replace(/\/$/, "") || path.basename(file) === name);

/** The files a document names, in backticks or as a link. Code blocks don't count. */
function filesNamedIn(doc: string): string[] {
  const text = read(doc).replace(/^```.*?^```/gms, "");
  const linked = Array.from(text.matchAll(/\]\((?![a-z]+:|#)([^)#]+)/g), (m) => m[1]!);
  const quoted = Array.from(text.matchAll(/`([\w@.-]+(?:\/[\w@.-]+)*\/?)`/g), (m) => m[1]!).filter(
    (name) => /\.(css|example|html|json|md|sql|tsx?|ya?ml)$/.test(name) || FOLDERS.includes(name.split("/")[0]!)
  );
  return [...linked, ...quoted];
}

describe("the documentation", () => {
  it.each(["DOCUMENTATION.md", "README.md", "DEPLOY.md"])("%s only names files that exist", (doc) => {
    const named = filesNamedIn(doc);
    expect(named).not.toEqual([]);
    expect(named.filter((name) => !exists(name))).toEqual([]);
  });

  it("the README's project layout is right, and lists everything in the client's folders", () => {
    let folder = "";
    const layout = /^```\n(client\/src\/\n.*?)\n```/ms.exec(read("README.md"))![1]!.split("\n").map((line) => {
      const [, indent, name, contents] = /^( *)(\S+) *(.*)$/.exec(line)!;
      if (!indent) folder = name!;
      return { name: indent ? folder + name : name!, contents: contents! };
    });
    expect(layout.map(({ name }) => name).filter((name) => !exists(name))).toEqual([]);

    const listed = layout.filter(({ name, contents }) => name.startsWith("client/") && contents);
    expect(listed).not.toEqual([]);
    for (const { name, contents } of listed) {
      const inside = readdirSync(path.join(root, name), { withFileTypes: true })
        .filter((file) => !file.name.startsWith(".") && !file.name.includes(".test."))
        .map((file) => (file.isDirectory() ? `${file.name}/` : file.name.replace(/\.tsx?$/, "")));
      expect(contents.replace(/ \([^)]*\)/g, "").split(", ").sort(), name).toEqual(inside.sort());
    }
  });

  it("the list of tests has every test file, and adds up", () => {
    const docs = read("DOCUMENTATION.md");
    const rows = Array.from(docs.matchAll(/^\| `(\S+\.test\.tsx?)` \| (\d+) \|/gm), (m) => ({ file: m[1]!, tests: Number(m[2]) }));
    expect(rows.map(({ file }) => file).sort()).toEqual(files.filter((file) => /\.test\.tsx?$/.test(file)).sort());
    const total = rows.reduce((sum, { tests }) => sum + tests, 0);
    expect(docs).toContain(`There are ${total} tests across ${rows.length} files:`);
    expect(docs).toContain(`**${total - 2} passed / 2 failed**`);
  });
});
