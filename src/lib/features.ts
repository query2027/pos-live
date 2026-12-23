export const features = {
  receipts: true,
  meterReadings: true,
  automations: true,
  reports: true,
} as const;

export type FeatureKey = keyof typeof features;
