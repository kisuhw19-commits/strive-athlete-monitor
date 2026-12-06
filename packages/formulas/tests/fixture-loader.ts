import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));

// packages/formulas/tests/ → strive-athlete-monitor/qa/fixtures/formulas.yaml
const FIXTURE_PATH = resolve(
  __dirname,
  "../../../qa/fixtures/formulas.yaml",
);

export type FixtureMeta = {
  spec_version: string;
  last_updated: string;
  authoritative_source: string;
};

export type FixtureValueField = {
  value: unknown;
  unit?: string;
  tolerance?: number;
  tolerance_type?: "absolute" | "relative_pct";
  source?: string;
};

export type FixtureEntry = {
  id: string;
  name: string;
  section: string;
  tier_required: string[];
  version: string;
  inputs: Record<string, FixtureValueField>;
  expected_output: Record<string, FixtureValueField>;
  expected_flag?: {
    type: string;
    severity: string;
    evidence: Record<string, unknown>;
  } | null;
  notes?: string;
};

export type FormulasFixtureFile = {
  meta: FixtureMeta;
  formulas: FixtureEntry[];
};

let cached: FormulasFixtureFile | null = null;

export function loadFixtures(): FormulasFixtureFile {
  if (cached) return cached;
  const content = readFileSync(FIXTURE_PATH, "utf-8");
  cached = parse(content) as FormulasFixtureFile;
  return cached;
}

export function getFixtureById(id: string): FixtureEntry {
  const fixture = loadFixtures().formulas.find((f) => f.id === id);
  if (!fixture) throw new Error(`fixture not found: ${id}`);
  return fixture;
}
