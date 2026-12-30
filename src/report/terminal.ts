import type { Report } from "./build.js";
import type { Segment } from "./snippet.js";
import type { Progress } from "../run.js";

export interface Screen {
  isTTY: boolean;
  colour: boolean;
  columns: number;
  write(text: string): void;
}

export function createScreen(stream: NodeJS.WriteStream = process.stderr): Screen {
  const { NO_COLOR, FORCE_COLOR, TERM } = process.env;
  const isTTY = stream.isTTY === true;
  return { isTTY, colour: !NO_COLOR && (FORCE_COLOR ? FORCE_COLOR !== "0" : isTTY && TERM !== "dumb"), columns: stream.columns || 80, write: (text) => void stream.write(text) };
}

/** Escape characters in an app's answer could move the cursor or change the window title, so they are removed. */
export const clean = (text: string): string => text.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "");

/** The same idea as in the report: A's data is blue, B's is orange, and a letter says so without colour. */
export function paint(screen: Screen) {
  const style = (codes: string, text: string) => (screen.colour ? `\u001B[${codes}m${text}\u001B[0m` : text);
  const truecolor = /truecolor|24bit/.test(process.env["COLORTERM"] ?? "");
  const colours = truecolor ? { a: "38;2;29;86;201;48;2;227;236;253", b: "38;2;168;72;10;48;2;252;235;221" } : { a: "38;5;26;48;5;189", b: "38;5;130;48;5;223" };
  return {
    bold: (text: string) => style("1", text),
    grey: (text: string) => style("2", text),
    owned: (owner: "a" | "b", text: string) => (screen.colour ? style(colours[owner], ` ${owner.toUpperCase()} ${clean(text)} `) : `[${owner.toUpperCase()}: ${clean(text)}]`),
  };
}

/** One calm line that updates in place. Without a terminal it prints one line per stage instead. */
export class ProgressLine {
  readonly #screen: Screen;
  #lastStage = "";

  constructor(screen: Screen) {
    this.#screen = screen;
  }

  update(progress: Progress): void {
    const text = {
      exploring: () => {
        const { a, b, n } = (progress as Extract<Progress, { stage: "exploring" }>).pages;
        return `Exploring the app: ${a} pages as user A, ${b} as user B, ${n} signed out`;
      },
      "checking-people": () => "Checking that A and B are two different signed-in people",
      testing: () => `Repeating A's requests as B: ${"done" in progress ? `${progress.done} of ${progress.total}` : ""}`,
      "testing-changes": () => `Trying A's changes as B, and putting them back: ${"done" in progress ? `${progress.done + 1} of ${progress.total}` : ""}`,
    }[progress.stage]();
    if (this.#screen.isTTY) this.#screen.write(`\r\u001B[2K  ${text.slice(0, this.#screen.columns - 3)}`);
    else if (progress.stage !== this.#lastStage) this.#screen.write(`  ${text.split(":")[0]}...\n`);
    this.#lastStage = progress.stage;
  }

  clear(): void {
    if (this.#screen.isTTY) this.#screen.write("\r\u001B[2K");
  }
}

export function printReport(report: Report, screen: Screen, reportPath: string): void {
  const { bold, grey, owned } = paint(screen);
  const line = (text = ""): void => screen.write(`${text}\n`);
  line();
  line(`  ${bold(report.answer)}`);
  line(`  ${grey(`${report.pages.a + report.pages.b + report.pages.visitor} pages explored, ${report.requestsTested} requests tested, ${report.seconds} seconds`)}`);
  for (const warning of report.warnings) line(`\n  ${bold("Note:")} ${clean(warning)}`);

  const show = (finding: Report["findings"][number], number: string): void => {
    line();
    line(`  ${number} ${bold(clean(finding.title))}`);
    line(`     ${grey(`${finding.route}${finding.noSignIn ? "   no sign-in needed" : ""}`)}`);
    // The longest one says the most: a whole secret sentence rather than an id.
    const proof = finding.b.segments.filter(({ owner }) => owner === (finding.kind === "change" ? "b" : "a")).sort((x, y) => y.text.length - x.text.length)[0];
    if (proof) line(`     ${finding.b.heading}: ${owned(proof.owner!, shorten(proof, screen.columns - 24))}`);
  };
  report.findings.forEach((finding, index) => show(finding, `${index + 1}.`.padEnd(2)));
  if (report.pleaseCheck.length > 0) {
    line(`\n  ${bold("Please check")}`);
    report.pleaseCheck.forEach((finding) => show(finding, "- "));
  }
  line();
  line(`  ${grey("I can't test everything. The report lists what I didn't.")}`);
  line(`  Report: ${reportPath}`);
  if (!report.practice) line(`  ${grey("Open it with: npx twousers report")}`);
  line();
}

const shorten = ({ text }: Segment, length: number): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, Math.max(10, length - 1))}\u2026` : flat;
};
