// Replacement for the build-time @hatch/space-sdk/fields macro.
// Values mirror the Zod request schemas in server/src/actions.ts.
export const FIELDS = {
  placeOrder: {
    lots: {
      type: "number" as const,
      min: 1,
      max: 10000,
      step: 1,
      required: true,
    },
    stopPrice: {
      type: "number" as const,
      min: 0.01,
      step: "any" as const,
    },
  },
  updateProfile: {
    nickname: {
      type: "text" as const,
      minLength: 1,
      maxLength: 12,
      required: true,
    },
    motto: {
      type: "text" as const,
      maxLength: 40,
    },
  },
  debugKmoney: {
    amount: {
      type: "number" as const,
      min: -100000,
      max: 100000,
      step: 1,
    },
  },
} as const;
