export type RuleListCategory = 'ads' | 'trackers' | 'cookies' | 'annoyances' | 'malware' | 'custom';

export interface RuleListDefinition {
  readonly id: string;
  readonly name: string;
  readonly category: RuleListCategory;
  readonly source: 'first-party' | 'community';
  readonly license: string;
  readonly attribution: string;
  readonly updateIntervalHours: number;
  readonly enabledByDefault: boolean;
}

const firstPartyAttribution = 'ClearBrowse contributors';

export const FIRST_PARTY_RULE_LISTS: readonly RuleListDefinition[] = [
  {
    id: 'clearbrowse-ads',
    name: 'ClearBrowse Ads',
    category: 'ads',
    source: 'first-party',
    license: 'UNLICENSED (internal review required before redistribution)',
    attribution: firstPartyAttribution,
    updateIntervalHours: 24,
    enabledByDefault: false,
  },
  {
    id: 'clearbrowse-trackers',
    name: 'ClearBrowse Trackers',
    category: 'trackers',
    source: 'first-party',
    license: 'UNLICENSED (internal review required before redistribution)',
    attribution: firstPartyAttribution,
    updateIntervalHours: 24,
    enabledByDefault: false,
  },
  {
    id: 'clearbrowse-cookies',
    name: 'ClearBrowse Cookie Consent',
    category: 'cookies',
    source: 'first-party',
    license: 'UNLICENSED (internal review required before redistribution)',
    attribution: firstPartyAttribution,
    updateIntervalHours: 24,
    enabledByDefault: false,
  },
  {
    id: 'clearbrowse-annoyances',
    name: 'ClearBrowse Annoyances',
    category: 'annoyances',
    source: 'first-party',
    license: 'UNLICENSED (internal review required before redistribution)',
    attribution: firstPartyAttribution,
    updateIntervalHours: 24,
    enabledByDefault: false,
  },
  {
    id: 'clearbrowse-malware',
    name: 'ClearBrowse Malware',
    category: 'malware',
    source: 'first-party',
    license: 'UNLICENSED (internal review required before redistribution)',
    attribution: firstPartyAttribution,
    updateIntervalHours: 6,
    enabledByDefault: false,
  },
  {
    id: 'clearbrowse-custom',
    name: 'ClearBrowse Custom',
    category: 'custom',
    source: 'first-party',
    license: 'UNLICENSED (internal review required before redistribution)',
    attribution: firstPartyAttribution,
    updateIntervalHours: 24,
    enabledByDefault: false,
  },
];
