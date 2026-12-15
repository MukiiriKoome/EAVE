import test from "node:test";
import assert from "node:assert/strict";
import {
  composeMasterResumeMarkdown,
  createDefaultMasterProfile,
} from "../src/shared/career";
import {
  composeParsedCvMarkdown,
  parseResumeText,
} from "../src/shared/cvImport";
import {
  mergeParsedCvIntoMasterProfile,
  parseCvMarkdown,
  relocateSelectedLinksToHeader,
} from "../src/shared/cvMarkdown";

test("Selected Links mapping: parseCvMarkdown classifies Selected Links, Links, and Online Profiles without warnings", () => {
  const md = [
    "# Jordan Lee",
    "**Senior Platform Engineer**",
    "London, UK",
    "",
    "## Selected Links",
    "- GitHub: https://github.com/jordanlee-dev",
    "- LinkedIn: https://www.linkedin.com/in/jordan-lee-eng",
    "- Portfolio: https://jordanlee.dev",
    "",
    "## Experience",
    "### Staff Engineer — Northstar Cloud",
    "2021 – Present",
    "- Reduced p99 latency by 42% across 18 microservices.",
    "",
    "## Projects",
    "- **Telemetry CLI:** Built Rust CLI used by 900 engineers. (https://github.com/jordanlee-dev/telemetry-cli)",
  ].join("\n");

  const parsed = parseCvMarkdown(md);
  assert.equal(parsed.warnings.length, 0);
  assert.deepEqual(parsed.unparsedSections, []);
  assert.equal(parsed.identity.links.length, 3);
  assert.deepEqual(
    parsed.identity.links.map((l) => l.label),
    ["GitHub", "LinkedIn", "Portfolio"],
  );
  assert.equal(parsed.identity.links[0].url, "https://github.com/jordanlee-dev");
  assert.equal(parsed.projects.length, 1);
  assert.ok(parsed.projects[0].url.includes("telemetry-cli"));
});

test("Selected Links mapping: relocateSelectedLinksToHeader moves top-level links to contact header and preserves body content", () => {
  const md = [
    "# Jordan Lee",
    "**Senior Platform Engineer**",
    "London, UK | jordan@example.com | +44 7700 900123",
    "",
    "## Summary",
    "Distributed systems engineer with 9 years leading production reliability.",
    "",
    "## Selected Links",
    "GitHub: https://github.com/jordanlee-dev | LinkedIn: https://linkedin.com/in/jordanlee | Portfolio: https://jordanlee.dev",
    "",
    "## Experience",
    "### Lead Engineer — SignalWorks",
    "2020 – Present",
    "- Scaled ingestion pipeline to 140k events/sec at 99.98% SLA.",
    "",
    "## Projects",
    "### OpenTrace",
    "- Open-source tracer (https://github.com/jordanlee-dev/opentrace).",
  ].join("\n");

  const relocated = relocateSelectedLinksToHeader(md);
  assert.ok(!/^##\s+Selected Links\b/im.test(relocated), "Standalone Selected Links section must be removed");
  assert.ok(
    relocated.includes(
      "[GitHub](https://github.com/jordanlee-dev) | [LinkedIn](https://linkedin.com/in/jordanlee) | [Portfolio](https://jordanlee.dev)",
    ),
    "Links must be rendered cleanly in the contact header",
  );
  assert.ok(relocated.includes("London, UK | jordan@example.com | +44 7700 900123"));
  assert.ok(relocated.includes("140k events/sec at 99.98% SLA"));
  assert.ok(relocated.includes("https://github.com/jordanlee-dev/opentrace"), "Project link must remain in Projects");
});

test("Duplicate unmapped heading emits warning only once while preserving custom section content", () => {
  const md = [
    "# Priya Nair",
    "**Product Designer**",
    "",
    "## Experience",
    "### Principal Designer — LatticeWorks",
    "2022 – Present",
    "- Led design system unification across 6 web surfaces.",
    "",
    "## Community Leadership",
    "- Organized annual design critique summit (320 attendees).",
    "",
    "## Community Leadership",
    "- Mentored 14 early-career product designers.",
  ].join("\n");

  const parsed = parseCvMarkdown(md);
  assert.equal(parsed.unparsedSections.length, 2);
  assert.equal(parsed.warnings.length, 1);
  assert.ok(parsed.warnings[0].includes("Community Leadership"));

  const base = createDefaultMasterProfile("Priya Nair", 1_700_000_000_000);
  const merged = mergeParsedCvIntoMasterProfile(base, parsed, { now: 1_700_000_000_100 });
  assert.equal(merged.warnings.length, 1);
  assert.equal(merged.profile.experience.length, 1);
});

test("composeMasterResumeMarkdown and parseResumeText round-trip Selected Links cleanly", () => {
  const rawImportedText = [
    "SAMIRA PATEL",
    "Staff Security Engineer",
    "samira@patel.sec",
    "",
    "SELECTED LINKS",
    "GitHub: github.com/samirapatel",
    "LinkedIn: linkedin.com/in/samirapatel",
    "Website: https://patel.sec",
    "",
    "EXPERIENCE",
    "CloudShield Inc — Staff Security Engineer",
    "2020 - Present",
    "• Built zero-trust SSH CA serving 12,000 engineers.",
    "",
    "SKILLS",
    "Go, Cryptography, AWS KMS, Kubernetes",
  ].join("\n");

  const structured = parseResumeText(rawImportedText);
  assert.ok(structured.links.some((l) => l.includes("github.com/samirapatel")));
  assert.ok(structured.links.some((l) => l.includes("linkedin.com/in/samirapatel")));

  const composed = composeParsedCvMarkdown(structured);
  assert.ok(!/^##\s+Selected Links\b/im.test(composed));
  assert.ok(composed.includes("[GitHub](https://github.com/samirapatel)"));
  assert.ok(composed.includes("[LinkedIn](https://linkedin.com/in/samirapatel)"));

  const master = createDefaultMasterProfile("Samira Patel", 1_700_000_000_000);
  master.identity.links = [
    { id: "lnk_1", label: "GitHub", url: "https://github.com/samirapatel" },
    { id: "lnk_2", label: "LinkedIn", url: "https://www.linkedin.com/in/samirapatel" },
  ];
  const masterMd = composeMasterResumeMarkdown(master);
  assert.ok(masterMd.includes("[GitHub](https://github.com/samirapatel)"));
  assert.ok(masterMd.includes("[LinkedIn](https://www.linkedin.com/in/samirapatel)"));
});
