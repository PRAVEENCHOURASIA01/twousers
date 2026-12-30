// Compares TwoUsers with the simplest possible check, "did user B get a 200?", on the practice app: npm run eval:naive
import { sortResults } from "../dist/findings.js";
import { isPlanted, practiceRun } from "./practice-run.mjs";

const { outcome, requests } = await practiceRun();
const flagged = requests.filter(({ status }) => status >= 200 && status < 300);
const real = flagged.filter(({ shape }) => isPlanted(shape));
const { leaks, pleaseCheck } = sortResults(outcome);
const wrong = leaks.filter(({ shape }) => !isPlanted(shape));
console.log(`Requests of user A repeated as user B: ${requests.length}`);
console.log(`"Did B get a 200?" flags ${flagged.length}. ${real.length} are real, ${flagged.length - real.length} are false alarms.`);
console.log(`TwoUsers reports ${leaks.length} leaks covering ${leaks.reduce((sum, { examples }) => sum + examples.length, 0)} requests. ${wrong.length} are false alarms. It asks a person to check ${pleaseCheck.length} more.`);
