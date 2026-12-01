// CMS 2026 MIPS CQM, version 10.0. The public specification supplies the
// eligibility and outcome identifiers; charge descriptions stay in the licensed catalog.
export const measure182 = {
  id: '182',
  year: 2026,
  title: 'Functional Outcome Assessment',
  start: '2026-01-01',
  end: '2026-12-31',
  specification: 'https://qpp.cms.gov/docs/QPP_quality_measure_specifications/CQM-Measures/2026_Measure_182_MIPSCQM.pdf',
} as const

export const measure182EncounterCodes = new Set([
  '92540','92541','92542','92544','92546','92548','92549','92505','92607','92610','92611','92612','92614','92616',
  '96125','92622','92626','97129','97161','97162','97163','97164','97165','97166','97167','97168',
  '98000','98001','98002','98003','98004','98005','98006','98007','98008','98009','98010','98011','98012','98013','98014','98015','98016',
  '98940','98941','98942','98943','99202','99203','99204','99205','99212','99213','99214','99215',
  '99341','99342','99344','99345','99347','99348','99349','99350',
])

export const measure182Outcomes = {
  G8539: { result: 'met', label: 'Standardized assessment today found deficits and a care plan for them was documented within two days' },
  G8542: { result: 'met', label: 'Standardized assessment today found no functional deficits' },
  G8942: { result: 'met', label: 'Standardized assessment in the previous 30 days and a care plan for the deficits documented within two days of the assessment' },
  G8540: { result: 'exception', label: 'No standardized assessment today and the reason for ineligibility was documented' },
  G9227: { result: 'exception', label: 'Assessment documented, no care plan today, and the reason for ineligibility was documented' },
  G8541: { result: 'not_met', label: 'Standardized assessment absent without a documented reason' },
  G8543: { result: 'not_met', label: 'Positive standardized assessment documented, care plan late or absent without a documented reason' },
} as const

export type Measure182Outcome = keyof typeof measure182Outcomes
export const isMeasure182Outcome = (value: unknown): value is Measure182Outcome =>
  typeof value === 'string' && Object.hasOwn(measure182Outcomes, value)
