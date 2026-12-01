// Every setting a maintainer is likely to change lives here.
// Edit, save, preview with `npm run dev`, then publish (see docs/SOP.md).

// Data API. The site calls its own Worker proxy first (cached, compressed)
// and the portal API directly if the proxy fails or is slow.
export const API_PROXY = '/api/graphql';
export const API_DIRECT = 'https://arranger-environmental.imicroseq-dataportal.ca/graphql';
// Proxy slower than this (ms) -> also call the portal API directly, first answer wins.
// Lower = more load on the portal.
export const HEDGE_MS = 4000;
// Typical time (ms) the portal takes to answer directly when it is slow (measured Dec 2026: 3.8-5.5 s).
export const PORTAL_SLOW_MS = 4600;
// Still loading after this (ms) -> show this message under the spinner, with a bar below it.
// The bar is only an estimate: ~85% full when a direct answer is expected
// (HEDGE_MS + PORTAL_SLOW_MS after loading started), then it creeps.
export const SLOW_MS = 2000;
export const SLOW_MESSAGE = 'Fetching data still, please wait…';

// Date field used for every time axis.
export const DATE_FIELD = 'sample_collection_start_date';

// A site is "active" if it has a sample collected within this many days.
export const ACTIVE_DAYS = 365;
// Site menus (viral loads, and Add a site on the beta page): added to sites with no RT-PCR viral load data within ACTIVE_DAYS.
export const HISTORIC_SUFFIX = ' (historic)';

// Explorer: fields offered on the X axis / Segment By dropdowns.
// key = portal field name, value = label shown on the page.
// 'Year' and 'Year-Month' are built from DATE_FIELD.
export const EXPLORER_FIELDS = {
  'Year-Month': 'Year-Month',
  Year: 'Year',
  organism: 'Organism',
  geo_loc_name_state_province_territory: 'Province/Territory',
  environmental_site: 'Environmental site',
  environmental_material: 'Environmental material',
  purpose_of_sampling: 'Purpose of sampling',
  collection_device: 'Collection device',
  collection_method: 'Collection method',
  assay_type: 'Assay type',
  sample_collected_by_organisation_name: 'Collecting organisation',
};
export const EXPLORER_DEFAULT_X = 'Year-Month';
export const EXPLORER_DEFAULT_SEGMENT = 'organism';
// Segments beyond the largest N are grouped as "Other" (max 8: one per palette colour).
export const EXPLORER_TOP_N = 7;

// Metadata completeness panel: fields checked, in display order.
export const COMPLETENESS_FIELDS = {
  organism: 'Organism',
  sample_collection_start_date: 'Collection date',
  geo_loc_name_state_province_territory: 'Province/Territory',
  geo_loc_name_city: 'City',
  geo_loc_name_site: 'Site',
  environmental_site: 'Environmental site',
  environmental_material: 'Environmental material',
  collection_device: 'Collection device',
  collection_method: 'Collection method',
  purpose_of_sampling: 'Purpose of sampling',
  sample_collected_by_organisation_name: 'Collecting organisation',
  assay_type: 'Assay type',
  diagnostic_measurement_unit_1: 'Measurement unit (target 1)',
  gene_symbol_1: 'Gene symbol (target 1)',
  water_catchment_area_human_population_measurement_value: 'Catchment population',
  geo_loc_name_country: 'Country',
};

// Fields the data specification marks as required (data_specification/fields.tsv, required = TRUE).
// Marked "(required)" in the QA completeness chart. Sequencing-only required fields are left out:
// they are "Not Applicable" for RT-PCR samples by design.
export const REQUIRED_FIELDS = [
  'organism', 'purpose_of_sampling', 'sample_collected_by_organisation_name',
  'sample_collection_start_date', 'geo_loc_name_country', 'geo_loc_name_state_province_territory',
];

// QA: fields checked for values written more than one way ("Barrie" / "BARRIE"),
// and for several values packed into one ("Lab A;Lab B").
export const QA_NAME_FIELDS = {
  geo_loc_name_site: 'Site',
  geo_loc_name_city: 'City',
  geo_loc_name_state_province_territory: 'Province/Territory',
  sample_collected_by_organisation_name: 'Collecting organisation',
  environmental_site: 'Environmental site',
  environmental_material: 'Environmental material',
  collection_device: 'Collection device',
  collection_method: 'Collection method',
  organism: 'Organism',
  gene_symbol_1: 'Gene symbol (target 1)',
  diagnostic_measurement_unit_1: 'Measurement unit (target 1)',
};

// QA: "Group by" choices (completeness by group, latest sample by group).
export const QA_GROUP_FIELDS = {
  sample_collected_by_organisation_name: 'Collecting organisation',
  geo_loc_name_state_province_territory: 'Province/Territory',
  organism: 'Organism',
  assay_type: 'Assay type',
  purpose_of_sampling: 'Purpose of sampling',
  environmental_site: 'Environmental site',
  environmental_material: 'Environmental material',
  collection_device: 'Collection device',
  collection_method: 'Collection method',
};
// QA: the page-wide "Only this ..." filter at the top of the QA page applies to every live report.
export const QA_FILTER_FIELD = 'sample_collected_by_organisation_name';
// QA: largest groups shown in "by group" charts (the rest are listed as left out).
export const QA_MAX_GROUPS = 60;
// QA: field picked first in each report's dropdowns (any portal field name works).
export const QA_DEFAULTS = {
  profile: 'geo_loc_latitude',
  groupField: '', // '' = all key fields (COMPLETENESS_FIELDS) as a heatmap
  group: 'sample_collected_by_organisation_name',
  timeField: 'diagnostic_measurement_unit_1',
  each: 'geo_loc_name_site',
  one: 'geo_loc_name_state_province_territory',
};

// Values that mean "no real value" (compared after removing the [ontology id]).
export const NULL_TERMS = [
  '__missing__',
  'Not Provided',
  'Not Applicable',
  'Not Collected',
  'Missing',
  'Restricted Access',
];

// Viral loads (applied by the scheduled build, scripts/build-viral-loads.mjs).
export const VIRAL_ASSAY = 'Reverse transcription polymerase chain reaction assay';
export const SARS2 = 'Severe acute respiratory syndrome coronavirus 2';
export const SARS2_MAX = 2000; // SARS-CoV-2 values above this are dropped before averaging
export const PMMOV = 'Pepper mild mottle virus';
export const LOESS_SPAN = 0.2; // default for one site; viewers can change it on the page within the range below
export const LOESS_SPAN_AREA = 0.1; // default when several sites are combined (city or site "All")
export const LOESS_SPAN_MIN = 0.05;
export const LOESS_SPAN_MAX = 1;
// Beta page (beta.html), "Compare sites": sites shown first, by site name. Names not in the data are skipped.
export const BETA_COMPARE_SITES = ['Vancouver Iona Island', 'Edmonton Goldbar', 'Winnipeg North End', 'Toronto Ashbridges Bay', 'Montreal North'];

// Chart colours, in order of use. Checked for colour-blind separation; if you
// change them, keep at most 8 and re-check (see docs/ARCHITECTURE.md, "Charts").
export const PALETTE = ['#4A63E7', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
export const OTHER_COLOR = '#B8BEC9';

// Map markers: active sites in brand blue, historical in a lighter shade of it.
export const ACTIVE_COLOR = '#4A63E7';
export const HISTORICAL_COLOR = '#A9B7F4';
// Map: sites with fewer samples than this get no "Visualize this site's viral load" link.
export const MAP_VIRAL_MIN_SAMPLES = 10;
// Map: every site also links to its records in the portal explorer (?filters=<SQON>).
export const PORTAL_EXPLORER_URL = 'https://imicroseq-dataportal.ca/explorer/environmental';

// Link behind "How to use this dashboard" in the footer.
export const HELP_URL = 'https://github.com/brinkmanlab/iMicroSeqDataPortal_Dashboard/blob/main/docs/SOP.md#4-using-the-dashboard';
// Link behind "Source code on GitHub" in the footer.
export const SOURCE_URL = 'https://github.com/brinkmanlab/iMicroSeqDataPortal_Dashboard';
