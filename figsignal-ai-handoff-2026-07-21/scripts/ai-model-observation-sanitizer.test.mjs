import assert from "node:assert/strict";
import test from "node:test";

import {
  AI_MODEL_IDENTITY_KEYS,
  AI_MODEL_IMAGE_OBSERVATION_KEYS,
  AI_MODEL_IMAGE_QUALITY_KEYS,
  AI_MODEL_OBSERVATION_PAYLOAD_KEYS,
  AI_MODEL_REFERENCE_MATCH_KEYS,
  AI_MODEL_SIGNAL_KEYS,
  AI_MODEL_TEXT_READING_KEYS,
} from "../app/api/analyze/providers/ai-model-observation-payload.ts";
import { sanitizeAIModelObservationPayload } from "../app/api/analyze/providers/ai-model-observation-sanitizer.ts";

function signal(signalCode, overrides = {}) {
  return {
    signalCode,
    severity: "weak",
    region: null,
    observedValue: "visible candidate",
    expectedValue: null,
    referenceIds: [],
    ...overrides,
  };
}

function reading(kind, value, overrides = {}) {
  return {
    kind,
    value,
    completeness: "complete",
    region: null,
    ...overrides,
  };
}

function observation(
  imageId = "image-1",
  evidenceKey = "boxFront",
  overrides = {},
) {
  return {
    imageId,
    evidenceKey,
    quality: { readable: true, issues: ["none"] },
    identity: {
      observedProductNumber: null,
      observedProductName: null,
    },
    textIntegrity: ["facePaint", "figureFull", "accessories"].includes(evidenceKey)
      ? "not_applicable"
      : "coherent",
    textReadings: [],
    signals: [],
    ...overrides,
  };
}

function payload(observations = [observation()], referenceMatches = []) {
  return { observations, referenceMatches };
}

function hasIssue(result, path, code) {
  return result.recoverableIssues.some((issue) =>
    issue.path === path && issue.code === code
  );
}

test("valid model candidate signals are preserved and expected values are nulled", () => {
  const input = payload([observation("image-1", "boxFront", {
    signals: [
      signal("unexpected_visible_text", {
        severity: "info",
        observedValue: "  MOCK TEST DATA  ",
        expectedValue: "must not survive",
        referenceIds: ["case-1"],
        region: { x: 0, y: 0, width: 1, height: 1 },
      }),
    ],
  })]);
  const before = structuredClone(input);
  const result = sanitizeAIModelObservationPayload(input);

  assert.equal(result.success, true);
  assert.deepEqual(input, before);
  assert.deepEqual(result.data.observations[0].signals, [{
    signalCode: "unexpected_visible_text",
    severity: "info",
    region: { x: 0, y: 0, width: 1, height: 1 },
    observedValue: "MOCK TEST DATA",
    expectedValue: null,
    referenceIds: ["case-1"],
  }]);
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].signals[0].expectedValue",
      "unexpected_expected_value_removed",
    ),
    true,
  );
});

test("invalid signal candidates are removed with original input indexes", () => {
  const input = payload([observation("image-1", "boxFront", {
    signals: [
      signal("garbled_print", { observedValue: "valid garble" }),
      signal("unknown-model-code"),
      signal("jan_mismatch", { severity: "clear" }),
      signal("paint_boundary_irregularity"),
      signal("unexpected_visible_text", { severity: "clear" }),
      signal("unexpected_visible_text", { observedValue: null }),
      signal("garbled_print", { observedValue: "line\nbreak" }),
    ],
  })]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(
    result.data.observations[0].signals.map(({ signalCode }) => signalCode),
    ["garbled_print"],
  );
  assert.equal(hasIssue(result, "$.observations[0].signals[1].signalCode", "unknown_signal_code_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].signals[2].signalCode", "server_derived_signal_from_model_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].signals[3].signalCode", "signal_role_mismatch_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].signals[4].severity", "signal_severity_not_allowed_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].signals[5].observedValue", "unsafe_signal_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].signals[6].observedValue", "unsafe_signal_removed"), true);
});

test("Unicode line and paragraph separators remove unsafe signal values", () => {
  const input = payload([observation("image-1", "boxFront", {
    signals: [
      signal("unexpected_visible_text", { observedValue: "line\u2028separator" }),
      signal("garbled_print", { observedValue: "paragraph\u2029separator" }),
      signal("unexpected_visible_text", {
        observedValue: "정상 한글 日本語 English",
      }),
    ],
  })]);
  const before = structuredClone(input);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(input, before);
  assert.deepEqual(
    result.data.observations[0].signals.map(({ observedValue }) => observedValue),
    ["정상 한글 日本語 English"],
  );
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].signals[0].observedValue",
      "unsafe_signal_removed",
    ),
    true,
  );
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].signals[1].observedValue",
      "unsafe_signal_removed",
    ),
    true,
  );
});

test("signal length uses the Registry code-point boundary", () => {
  const boundary = "가".repeat(500);
  const input = payload([observation("image-1", "boxFront", {
    signals: [
      signal("unexpected_visible_text", { observedValue: boundary }),
      signal("garbled_print", { observedValue: `${boundary}나` }),
    ],
  })]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.equal(result.data.observations[0].signals.length, 1);
  assert.equal(result.data.observations[0].signals[0].observedValue, boundary);
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].signals[1].observedValue",
      "unsafe_signal_removed",
    ),
    true,
  );
});

test("registered text readings are trimmed and preserve meaningful internal spaces", () => {
  const input = payload([observation("image-1", "boxFront", {
    textReadings: [
      reading("product_number", "  No  803  "),
      reading("manufacturer", "  Good Smile Company  "),
    ],
  })]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(
    result.data.observations[0].textReadings.map(({ value }) => value),
    ["No  803", "Good Smile Company"],
  );
  assert.deepEqual(result.recoverableIssues, []);
});

test("unknown, role-mismatched, unsafe, and overlong readings are removed", () => {
  const input = payload([observation("image-1", "boxFront", {
    textReadings: [
      reading("unknown_kind", "value"),
      reading("jan_code", "1234567890123"),
      reading("product_number", "803/invalid"),
      reading("manufacturer", "Good\nSmile"),
      reading("product_number", "x".repeat(41)),
      reading("copyright", "copyright text"),
    ],
  })]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(result.data.observations[0].textReadings, []);
  assert.equal(hasIssue(result, "$.observations[0].textReadings[0].kind", "unknown_text_reading_kind_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].textReadings[1].kind", "text_reading_role_mismatch"), true);
  assert.equal(hasIssue(result, "$.observations[0].textReadings[2].value", "unsafe_text_reading_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].textReadings[3].value", "unsafe_text_reading_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].textReadings[4].value", "unsafe_text_reading_removed"), true);
  assert.equal(hasIssue(result, "$.observations[0].textReadings[5].kind", "text_reading_role_mismatch"), true);
});

test("JAN normalization removes separators only for duplicate detection", () => {
  const input = payload([observation("image-1", "barcode", {
    textReadings: [
      reading("jan_code", "  123-45  "),
      reading("jan_code", "123 45"),
      reading("jan_code", "99999"),
    ],
  })]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(
    result.data.observations[0].textReadings.map(({ value }) => value),
    ["123-45", "99999"],
  );
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].textReadings[1]",
      "duplicate_text_reading_removed",
    ),
    true,
  );
});

test("case-fold and whitespace normalization remove only equivalent readings", () => {
  const input = payload([observation("image-1", "boxFront", {
    textReadings: [
      reading("product_number", "ABC  803"),
      reading("product_number", "abc 803"),
      reading("product_number", "ABC 804"),
    ],
  })]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(
    result.data.observations[0].textReadings.map(({ value }) => value),
    ["ABC  803", "ABC 804"],
  );
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].textReadings[1]",
      "duplicate_text_reading_removed",
    ),
    true,
  );
});

test("identity candidates are trimmed or independently nulled without removing observation", () => {
  const input = payload([
    observation("image-1", "boxFront", {
      identity: {
        observedProductNumber: "  No 803  ",
        observedProductName: "  Conan Edogawa  ",
      },
    }),
    observation("image-2", "boxBack", {
      identity: {
        observedProductNumber: "803/invalid",
        observedProductName: "bad\nname",
      },
    }),
  ]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(result.data.observations[0].identity, {
    observedProductNumber: "No 803",
    observedProductName: "Conan Edogawa",
  });
  assert.deepEqual(result.data.observations[1].identity, {
    observedProductNumber: null,
    observedProductName: null,
  });
  assert.equal(hasIssue(result, "$.observations[1].identity.observedProductNumber", "unsafe_identity_number_removed"), true);
  assert.equal(hasIssue(result, "$.observations[1].identity.observedProductName", "unsafe_identity_name_removed"), true);
  assert.equal(result.data.observations.length, 2);
});

test("Unicode line and paragraph separators independently null identity names", () => {
  const input = payload([
    observation("image-1", "boxFront", {
      identity: {
        observedProductNumber: "2069",
        observedProductName: "Hitori\u2028Gotoh",
      },
    }),
    observation("image-2", "boxBack", {
      identity: {
        observedProductNumber: "2069",
        observedProductName: "Hitori\u2029Gotoh",
      },
    }),
  ]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(result.data.observations.map(({ identity }) => identity), [
    { observedProductNumber: "2069", observedProductName: null },
    { observedProductNumber: "2069", observedProductName: null },
  ]);
  assert.equal(
    hasIssue(
      result,
      "$.observations[0].identity.observedProductName",
      "unsafe_identity_name_removed",
    ),
    true,
  );
  assert.equal(
    hasIssue(
      result,
      "$.observations[1].identity.observedProductName",
      "unsafe_identity_name_removed",
    ),
    true,
  );
});

test("unicode single-line readings reject Unicode separators and keep normal scripts", () => {
  const input = payload([
    observation("image-1", "boxBack", {
      textReadings: [
        reading("warning_text", "경고\u2028문구"),
        reading("warning_text", "주의\u2029사항"),
        reading("warning_text", "주의 日本語 Warning"),
      ],
    }),
    observation("image-2", "baseMark", {
      textReadings: [
        reading("copyright", "COPY\u2028RIGHT"),
        reading("copyright", "COPY\u2029RIGHT"),
        reading("copyright", "© 회사 日本 2026"),
      ],
    }),
  ]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(
    result.data.observations.map(({ textReadings }) =>
      textReadings.map(({ value }) => value)
    ),
    [["주의 日本語 Warning"], ["© 회사 日本 2026"]],
  );
  for (const [observationIndex, readingIndex] of [
    [0, 0],
    [0, 1],
    [1, 0],
    [1, 1],
  ]) {
    assert.equal(
      hasIssue(
        result,
        `$.observations[${observationIndex}].textReadings[${readingIndex}].value`,
        "unsafe_text_reading_removed",
      ),
      true,
    );
  }
});

test("reference match is kept only when every code has a direct case connection", () => {
  const connectedSignal = signal("unexpected_visible_text", {
    observedValue: "visible",
    referenceIds: ["case-1"],
  });
  const input = payload([
    observation("image-1", "boxFront", { signals: [connectedSignal] }),
    observation("image-2", "boxFront", {
      signals: [signal("garbled_print", {
        observedValue: "garbled",
        referenceIds: ["case-1"],
      })],
    }),
  ], [{
    caseId: "case-1",
    similarity: "high",
    imageIds: ["image-1", "image-2"],
    signalCodes: ["unexpected_visible_text", "garbled_print"],
  }]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(result.data.referenceMatches, input.referenceMatches);
  assert.deepEqual(result.recoverableIssues, []);
});

test("reference matches are removed when any direct signal connection is unsafe", () => {
  const baseMatch = {
    caseId: "case-1",
    similarity: "low",
    imageIds: ["image-1"],
    signalCodes: ["unexpected_visible_text"],
  };
  const inputs = [
    payload([observation("image-1", "boxFront", {
      signals: [signal("unexpected_visible_text", {
        severity: "clear",
        referenceIds: ["case-1"],
      })],
    })], [baseMatch]),
    payload([
      observation("image-1", "boxFront"),
      observation("image-2", "boxFront", {
        signals: [signal("unexpected_visible_text", {
          referenceIds: ["case-1"],
        })],
      }),
    ], [baseMatch]),
    payload([observation("image-1", "boxFront", {
      signals: [signal("unexpected_visible_text", { referenceIds: [] })],
    })], [baseMatch]),
    payload([observation("image-1", "boxFront")], [{
      ...baseMatch,
      signalCodes: ["jan_mismatch"],
    }]),
    payload([observation("image-1", "boxFront", {
      signals: [signal("unexpected_visible_text", { referenceIds: ["case-1"] })],
    })], [{
      ...baseMatch,
      signalCodes: ["unexpected_visible_text", "unknown_signal"],
    }]),
  ];

  for (const input of inputs) {
    const result = sanitizeAIModelObservationPayload(input);
    assert.deepEqual(result.data.referenceMatches, []);
    assert.equal(
      hasIssue(result, "$.referenceMatches[0]", "reference_match_removed"),
      true,
    );
  }
});

test("sanitizer preserves observation order and emits exact model-only keys", () => {
  const input = payload([
    observation("image-2", "facePaint"),
    observation("image-1", "boxFront"),
  ]);
  const result = sanitizeAIModelObservationPayload(input);

  assert.deepEqual(
    result.data.observations.map(({ imageId }) => imageId),
    ["image-2", "image-1"],
  );
  assert.deepEqual(Object.keys(result.data), [...AI_MODEL_OBSERVATION_PAYLOAD_KEYS]);
  assert.deepEqual(Object.keys(result.data.observations[0]), [...AI_MODEL_IMAGE_OBSERVATION_KEYS]);
  assert.deepEqual(Object.keys(result.data.observations[0].quality), [...AI_MODEL_IMAGE_QUALITY_KEYS]);
  assert.deepEqual(Object.keys(result.data.observations[0].identity), [...AI_MODEL_IDENTITY_KEYS]);

  const readingResult = sanitizeAIModelObservationPayload(payload([
    observation("image-1", "boxFront", {
      textReadings: [reading("product_number", "803")],
      signals: [signal("unexpected_visible_text", { referenceIds: ["case-1"] })],
    }),
  ], [{
    caseId: "case-1",
    similarity: "low",
    imageIds: ["image-1"],
    signalCodes: ["unexpected_visible_text"],
  }]));
  assert.deepEqual(Object.keys(readingResult.data.observations[0].textReadings[0]), [...AI_MODEL_TEXT_READING_KEYS]);
  assert.deepEqual(Object.keys(readingResult.data.observations[0].signals[0]), [...AI_MODEL_SIGNAL_KEYS]);
  assert.deepEqual(Object.keys(readingResult.data.referenceMatches[0]), [...AI_MODEL_REFERENCE_MATCH_KEYS]);
});

test("recoverable diagnostics remain path-code only, deduplicated, capped, and value-free", () => {
  const secret = "AIza_SECRET inlineData.data /private/photo.jpg";
  const signals = Array.from({ length: 25 }, () =>
    signal("unknown-code", { observedValue: secret })
  );
  const result = sanitizeAIModelObservationPayload(payload([
    observation("image-1", "boxFront", { signals }),
  ]));

  assert.equal(result.recoverableIssues.length, 20);
  assert.ok(result.recoverableIssues.every((issue) =>
    Object.keys(issue).sort().join(",") === "code,path"
  ));
  const serialized = JSON.stringify(result.recoverableIssues);
  assert.equal(serialized.includes(secret), false);

  const duplicateIssueResult = sanitizeAIModelObservationPayload(payload([
    observation("image-1", "boxFront", {
      textReadings: [
        reading("product_number", "ABC"),
        reading("product_number", "abc"),
      ],
    }),
  ]));
  assert.equal(
    duplicateIssueResult.recoverableIssues.filter((issue) =>
      issue.code === "duplicate_text_reading_removed"
    ).length,
    1,
  );
});
