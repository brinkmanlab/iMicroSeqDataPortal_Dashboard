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
// No answer at all after this (ms) -> give up: the home page and Sample breakdown show the backup numbers,
// other panels an error. A slow but working portal can take about 10 s, so keep it well above that.
export const PORTAL_TIMEOUT_MS = 20000;
// Backup numbers, saved by the scheduled build (scripts/build-backup.mjs).
export const BACKUP_FILE = 'data/backup.json';
// Still loading after this (ms) -> show this message under the spinner, with a bar below it.
// The bar is only an estimate: ~85% full when a direct answer is expected
// (HEDGE_MS + PORTAL_SLOW_MS after loading started), then it creeps.
export const SLOW_MS = 2000;
export const SLOW_MESSAGE = 'Fetching data still, please wait…';

// Date field used for every time axis.
export const DATE_FIELD = 'sample_collection_start_date';

// Fields at the top of each portal record, not under data: filters and aggregations use the bare name.
// organization holds the study ID ("PHAC-NWMP").
export const TOP_LEVEL_FIELDS = ['organization'];

// A site is "active" if it has a sample collected within this many days.
export const ACTIVE_DAYS = 365;
// Site menus (viral loads, and Add a site on Compare sites): added to sites with no RT-PCR viral load data within ACTIVE_DAYS.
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
// Unit a combined view (City or Site "All") starts at, spelled as the portal stores it (without the [id]).
export const VIRAL_UNIT = 'copies per mililiter (C/ml)';
export const LOESS_SPAN = 0.2; // default for one site; viewers can change it on the page within the range below
export const LOESS_SPAN_AREA = 0.1; // default when several sites are combined (city or site "All")
export const COMPARE_LOESS_SPAN = 0.15; // default on Compare sites (compare.html)
export const LOESS_SPAN_MIN = 0.05;
export const LOESS_SPAN_MAX = 1;
// Beta graphs (beta.html): smoothing window in days, the same for every site (from the wave characteristics analysis).
export const WAVE_WINDOW = 196;
export const WAVE_WINDOW_MIN = 28;
export const WAVE_WINDOW_MAX = 365;
// Compare sites (compare.html): sites shown first, by site name. Names not in the data are skipped.
// The viral loads "Compare" link puts the site on screen first, then these.
// Most sites on one chart. Past the 8 PALETTE colours, sites reuse them with dashed lines.
export const COMPARE_MAX_SITES = 15;
export const COMPARE_SITES = [
  'Vancouver Iona Island', 'Edmonton Goldbar', 'Winnipeg North End', 'Toronto Ashbridges Bay', 'Ottawa-ROPEC',
  'Montreal North', 'Halifax Halifax',
];

// Chart colours, in order of use. Checked for colour-blind separation; if you
// change them, keep at most 8 and re-check (see docs/ARCHITECTURE.md, "Charts").
export const PALETTE = ['#4A63E7', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
export const OTHER_COLOR = '#B8BEC9';

// Map markers: active sites in brand blue, historical in gray (they differ in colour and in lightness,
// so they stay apart for colour-blind viewers too). The Sites hero card's "active" dot uses ACTIVE_COLOR.
export const ACTIVE_COLOR = '#4A63E7';
export const HISTORICAL_COLOR = '#80868B';
// Map: sites with fewer samples than this get no "Visualize this site's viral load" link.
export const MAP_VIRAL_MIN_SAMPLES = 10;
// Map: every site also links to its records in the portal explorer (?filters=<SQON>).
export const PORTAL_EXPLORER_URL = 'https://imicroseq-dataportal.ca/explorer/environmental';

// ─── Find samples (home page; public/js/ask.js) ─────────────────────────────
// A question becomes portal filters: the Worker (POST /api/ask) asks Claude, the page matches the words to
// stored values and links to the portal explorer. See docs/ARCHITECTURE.md, "Find samples".
export const ASK_API = '/api/ask';
export const ASK_MODEL = 'claude-haiku-5-5';
export const ASK_EFFORT = 'low'; // low | medium | high (thinking is off, so no xhigh/max)
export const ASK_MAX_TOKENS = 800; // longest answer Claude may write (an answer is ~100-300 tokens)
export const ASK_MAX_CHARS = 200; // longest question
export const ASK_MAX_VALUES = 40; // values per field sent to Claude (most samples first)
export const ASK_CACHE_SECONDS = 3600; // same question on the same day -> cached answer, no Claude call
export const ASK_TIMEOUT_MS = 20000;
// Fields Claude can filter on. Their live values go in the prompt, so keep each to a few dozen values.
export const ASK_FIELDS = {
  organism: 'Organism',
  geo_loc_name_state_province_territory: 'Province/Territory',
  organization: 'Study ID', // top level (TOP_LEVEL_FIELDS)
  populated_area_type: 'Urban or rural',
  environmental_site: 'Environmental site',
  environmental_material: 'Environmental material',
  environmental_material_properties: 'Material properties',
  proximal_environmental_site: 'Nearby environmental site',
  purpose_of_sampling: 'Purpose of sampling',
  collection_device: 'Collection device',
  collection_method: 'Collection method',
  specimen_processing: 'Specimen processing',
  presampling_activity: 'Presampling activity',
  assay_type: 'Assay type',
  taxonomic_identification_process: 'Taxonomic identification process',
  assay_target_name_1: 'Assay target (target 1)',
  gene_symbol_1: 'Gene symbol (target 1)',
  diagnostic_target_presence_1: 'Target detected (target 1)',
  diagnostic_measurement_unit_1: 'Measurement unit (target 1)',
  sample_collected_by_organisation_name: 'Collecting organisation',
  data_steward_contact_name: 'Data steward',
  sample_collection_project_name: 'Sample collection project',
  sequenced_by_organisation_name: 'Sequenced by',
  sequencing_instrument: 'Sequencing instrument',
  purpose_of_sequencing: 'Purpose of sequencing',
  viral_lineage: 'Viral lineage',
  nucleic_acid_extraction_kit: 'Nucleic acid extraction kit',
  available_data_types: 'Available data types',
  experimental_specimen_role_type: 'Specimen role',
};
// Fields with too many values for the prompt: Claude copies the words, the page matches them.
export const ASK_NAME_FIELDS = {
  geo_loc_name_site: 'Site',
  geo_loc_name_city: 'City',
  experimental_protocol_name: 'Protocol',
};
// "Samples with pH data": fields that can be asked for as present or missing (any field above can too).
export const ASK_HAS_FIELDS = {
  ph_measurement_value: 'pH',
  turbidity_measurement_value: 'Turbidity',
  conductivity_measurement_value: 'Conductivity',
  dissolved_oxygen_measurement_value: 'Dissolved oxygen',
  salinity_measurement_value: 'Salinity',
  total_suspended_solids_tss_measurement_value: 'Total suspended solids',
  total_daily_flow_rate_measurement_value: 'Daily flow rate',
  diagnostic_measurement_value_1: 'Measurement value (target 1)',
  genome_sequence_file_name: 'Sequence file',
  insdc_sequence_read_accession: 'Sequence read accession',
  geo_loc_latitude: 'GPS coordinates',
  water_catchment_area_human_population_measurement_value: 'Catchment population',
};
// IDs and accession numbers, matched exactly (as typed, upper case or lower case).
export const ASK_ID_FIELDS = {
  specimen_collector_sample_id: 'Sample ID',
  sampling_site_id: 'Sampling site ID',
  sampling_event_id: 'Sampling event ID',
  library_id: 'Library ID',
  insdc_sample_accession: 'BioSample accession',
  insdc_sequence_read_accession: 'Sequence read accession',
  insdc_project_accession: 'BioProject accession',
  genome_sequence_file_name: 'Sequence file',
};
// Number field for "sites serving over 100,000 people" (empty in the portal as of Dec 2026; the page says so).
export const ASK_POPULATION_FIELD = 'water_catchment_area_human_population_measurement_value';
// Find samples download: every matching sample, every portal column plus the study ID, no row limit (the portal's
// own download page stops at 22K). Through the Worker (POST /api/download), which checks Turnstile first.
export const DOWNLOAD_API = '/api/download';
export const PORTAL_DOWNLOAD_URL = 'https://arranger-environmental.imicroseq-dataportal.ca/download';
export const DOWNLOAD_MAX_BODY = 32 * 1024; // longest download request (filter + token) the Worker accepts, bytes
export const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';
export const CLAUDE_API_VERSION = '2026-10-21';
export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

// Link behind "How to use this dashboard" in the footer.
export const HELP_URL = 'https://github.com/brinkmanlab/iMicroSeqDataPortal_Dashboard/blob/main/docs/SOP.md#4-using-the-dashboard';
// Link behind "Source code on GitHub" in the footer.
export const SOURCE_URL = 'https://github.com/brinkmanlab/iMicroSeqDataPortal_Dashboard';
