import type {
  EvidenceKey,
  SignalSeverity,
} from "../contracts/common.ts";

export type SignalOrigin =
  | "model_candidate"
  | "server_derived";

export type ModelCandidateSignalGrounding = {
  type: "direct_observation";
  observedValueRequired: boolean;
  observedValueMaxLength: number;
  expectedValueRequired: false;
};

export type ServerDerivedSignalGrounding =
  | {
      type: "product_metadata";
      readingKind: "jan_code";
      productField: "janCode";
      requiredCompleteness: "complete";
    }
  | {
      type: "product_metadata";
      readingKind: "product_number";
      productField: "nendoroidNumber";
      requiredCompleteness: "complete";
    }
  | {
      type: "cross_image";
      readingKind: "jan_code";
      requiredCompleteness: "complete";
      minimumImages: 2;
    };

export type ModelCandidateSignalSeverity = Extract<SignalSeverity, "info" | "weak">;
export type ServerDerivedSignalSeverity = Extract<SignalSeverity, "clear">;

export type SignalDefinition =
  | {
      code: string;
      origin: "model_candidate";
      allowedEvidenceKeys: readonly EvidenceKey[];
      grounding: ModelCandidateSignalGrounding;
      allowedSeverities: readonly ModelCandidateSignalSeverity[];
    }
  | {
      code: string;
      origin: "server_derived";
      allowedEvidenceKeys: readonly EvidenceKey[];
      grounding: ServerDerivedSignalGrounding;
      allowedSeverities: readonly [ServerDerivedSignalSeverity];
    };

export const MODEL_SIGNAL_DEFINITIONS = [
  {
    code: "unexpected_visible_text",
    origin: "model_candidate",
    allowedEvidenceKeys: ["boxFront", "boxBack", "barcode", "baseMark"],
    grounding: {
      type: "direct_observation",
      observedValueRequired: true,
      observedValueMaxLength: 500,
      expectedValueRequired: false,
    },
    allowedSeverities: ["info", "weak"],
  },
  {
    code: "garbled_print",
    origin: "model_candidate",
    allowedEvidenceKeys: ["boxFront", "boxBack", "barcode", "baseMark", "purchaseProof"],
    grounding: {
      type: "direct_observation",
      observedValueRequired: true,
      observedValueMaxLength: 500,
      expectedValueRequired: false,
    },
    allowedSeverities: ["weak"],
  },
  {
    code: "paint_boundary_irregularity",
    origin: "model_candidate",
    allowedEvidenceKeys: ["facePaint", "figureFull"],
    grounding: {
      type: "direct_observation",
      observedValueRequired: true,
      observedValueMaxLength: 500,
      expectedValueRequired: false,
    },
    allowedSeverities: ["weak"],
  },
  {
    code: "base_mark_text_anomaly",
    origin: "model_candidate",
    allowedEvidenceKeys: ["baseMark"],
    grounding: {
      type: "direct_observation",
      observedValueRequired: true,
      observedValueMaxLength: 500,
      expectedValueRequired: false,
    },
    allowedSeverities: ["weak"],
  },
  {
    code: "jan_mismatch",
    origin: "server_derived",
    allowedEvidenceKeys: ["barcode", "boxBack"],
    grounding: {
      type: "product_metadata",
      readingKind: "jan_code",
      productField: "janCode",
      requiredCompleteness: "complete",
    },
    allowedSeverities: ["clear"],
  },
  {
    code: "product_number_mismatch",
    origin: "server_derived",
    allowedEvidenceKeys: ["boxFront", "boxBack", "barcode", "baseMark"],
    grounding: {
      type: "product_metadata",
      readingKind: "product_number",
      productField: "nendoroidNumber",
      requiredCompleteness: "complete",
    },
    allowedSeverities: ["clear"],
  },
  {
    code: "cross_image_barcode_conflict",
    origin: "server_derived",
    allowedEvidenceKeys: ["barcode", "boxBack"],
    grounding: {
      type: "cross_image",
      readingKind: "jan_code",
      requiredCompleteness: "complete",
      minimumImages: 2,
    },
    allowedSeverities: ["clear"],
  },
] as const satisfies readonly SignalDefinition[];

export type ModelSignalDefinition = (typeof MODEL_SIGNAL_DEFINITIONS)[number];
export type ModelSignalCode = ModelSignalDefinition["code"];
export type ModelCandidateSignalCode = Extract<
  ModelSignalDefinition,
  { origin: "model_candidate" }
>["code"];
export type ServerDerivedSignalCode = Extract<
  ModelSignalDefinition,
  { origin: "server_derived" }
>["code"];

export const MODEL_SIGNAL_CODE_VALUES: readonly ModelSignalCode[] =
  MODEL_SIGNAL_DEFINITIONS.map(({ code }) => code);

export const MODEL_CANDIDATE_SIGNAL_CODE_VALUES: readonly ModelCandidateSignalCode[] =
  MODEL_SIGNAL_DEFINITIONS
    .filter((definition) => definition.origin === "model_candidate")
    .map(({ code }) => code);

export const SERVER_DERIVED_SIGNAL_CODE_VALUES: readonly ServerDerivedSignalCode[] =
  MODEL_SIGNAL_DEFINITIONS
    .filter((definition) => definition.origin === "server_derived")
    .map(({ code }) => code);

export const MODEL_TEXT_READING_COMPLETENESS_VALUES = [
  "complete",
  "partial",
] as const;
export type ModelTextReadingCompleteness =
  (typeof MODEL_TEXT_READING_COMPLETENESS_VALUES)[number];

export type TextReadingCharacterPolicy =
  | "jan_digits_with_separators"
  | "product_number"
  | "manufacturer_name"
  | "unicode_single_line";

export type TextReadingNormalization =
  | "jan_digits"
  | "casefold_whitespace"
  | "unicode_whitespace";

export type TextReadingAutoDisplayPolicy =
  | "complete_only"
  | "never";

export type TextReadingProductField =
  | "janCode"
  | "nendoroidNumber"
  | "manufacturer";

export type ModelTextReadingDefinition = {
  kind: string;
  allowedEvidenceKeys: readonly EvidenceKey[];
  maxLength: number;
  allowedCompleteness: readonly ModelTextReadingCompleteness[];
  autoDisplay: TextReadingAutoDisplayPolicy;
  productField: TextReadingProductField | null;
  characterPolicy: TextReadingCharacterPolicy;
  normalization: TextReadingNormalization;
};

export const MODEL_TEXT_READING_DEFINITIONS = [
  {
    kind: "jan_code",
    allowedEvidenceKeys: ["barcode", "boxBack"],
    maxLength: 32,
    allowedCompleteness: MODEL_TEXT_READING_COMPLETENESS_VALUES,
    autoDisplay: "complete_only",
    productField: "janCode",
    characterPolicy: "jan_digits_with_separators",
    normalization: "jan_digits",
  },
  {
    kind: "product_number",
    allowedEvidenceKeys: ["boxFront", "boxBack", "barcode", "baseMark"],
    maxLength: 40,
    allowedCompleteness: MODEL_TEXT_READING_COMPLETENESS_VALUES,
    autoDisplay: "complete_only",
    productField: "nendoroidNumber",
    characterPolicy: "product_number",
    normalization: "casefold_whitespace",
  },
  {
    kind: "manufacturer",
    allowedEvidenceKeys: ["boxFront", "boxBack", "baseMark"],
    maxLength: 80,
    allowedCompleteness: MODEL_TEXT_READING_COMPLETENESS_VALUES,
    autoDisplay: "complete_only",
    productField: "manufacturer",
    characterPolicy: "manufacturer_name",
    normalization: "casefold_whitespace",
  },
  {
    kind: "copyright",
    allowedEvidenceKeys: ["boxBack", "baseMark"],
    maxLength: 120,
    allowedCompleteness: MODEL_TEXT_READING_COMPLETENESS_VALUES,
    autoDisplay: "never",
    productField: null,
    characterPolicy: "unicode_single_line",
    normalization: "unicode_whitespace",
  },
  {
    kind: "warning_text",
    allowedEvidenceKeys: ["boxBack"],
    maxLength: 160,
    allowedCompleteness: MODEL_TEXT_READING_COMPLETENESS_VALUES,
    autoDisplay: "never",
    productField: null,
    characterPolicy: "unicode_single_line",
    normalization: "unicode_whitespace",
  },
] as const satisfies readonly ModelTextReadingDefinition[];

export type ModelTextReadingKind =
  (typeof MODEL_TEXT_READING_DEFINITIONS)[number]["kind"];

export const MODEL_TEXT_READING_KIND_VALUES: readonly ModelTextReadingKind[] =
  MODEL_TEXT_READING_DEFINITIONS.map(({ kind }) => kind);
