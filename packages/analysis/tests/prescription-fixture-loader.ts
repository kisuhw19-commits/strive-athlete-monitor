import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));

// packages/analysis/tests/ → strive-athlete-monitor/qa/fixtures/prescription_rules.yaml
const FIXTURE_PATH = resolve(
  __dirname,
  "../../../qa/fixtures/prescription_rules.yaml",
);

export type PrescriptionRuleCase = {
  id: string;
  description: string;
  tier: "T1" | "T2" | "T3" | "T4";
  confidence: "high" | "medium" | "low" | "advisory_only";
  input_state: {
    acwr_ewma: number;
    flags_active: string[];
    consecutive_flag_days: number;
    injury_reported: boolean;
    injury_state?: import("../src/index.js").PrescriptionInput["injury_state"];
    is_test_day: boolean;
    danger_days_in_last_7: number;
  };
  expected_prescription: {
    state: "regular" | "technical" | "recovery" | "off_day";
    volume_adjustment_pct: number;
    intensity_cap: "low" | "moderate" | "high";
    medical_referral_banner: boolean;
    confidence_disclaimer_shown: boolean;
    load_check?: "increase" | "spike";
    decision_path?: string[];
  };
  notes?: string;
};

export type KnownDelta = {
  key: string;
  affected: string[];
  spec: string;
  impl: string;
  next: string;
};

export type PrescriptionFixtureFile = {
  meta: {
    spec_version: string;
    last_updated: string;
    authoritative_source: string;
  };
  rule_cases: PrescriptionRuleCase[];
  known_delta?: KnownDelta[];
};

let cached: PrescriptionFixtureFile | null = null;

export function loadPrescriptionFixtures(): PrescriptionFixtureFile {
  if (cached) return cached;
  const content = readFileSync(FIXTURE_PATH, "utf-8");
  cached = parse(content) as PrescriptionFixtureFile;
  return cached;
}

export function getPrescriptionCase(id: string): PrescriptionRuleCase {
  const c = loadPrescriptionFixtures().rule_cases.find((r) => r.id === id);
  if (!c) throw new Error(`prescription case not found: ${id}`);
  return c;
}
