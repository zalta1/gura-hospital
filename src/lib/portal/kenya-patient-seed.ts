/** Synthetic Kenya demo patients adapted from Xtension Labs' Care Connect seed (2026-11-29).
 * All phone numbers are generated demo values. No real patient records are used.
 */
export type KenyaPatientSeed = {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null;
  phone: string;
  doctorSlug: string;
  visitReason: string;
  careArea: string;
  language: "en" | "sw";
};

const core = [
  ["Amina", "Wanjiru", "1979-02-08", "amara-velloso", "Lab results review", "Ward 3A", "en"],
  ["John", "Kamau", "1968-03-14", "priya-santhanam", "Blood sugar follow-up", "Outpatient Clinic", "en"],
  ["John", "Kamau", "1981-11-02", "amara-velloso", "Blood pressure review", "Ward 3A", "en"],
  ["John", "Kamau", "1994-07-29", "yuki-tanabe", "General check-up", "Outpatient Clinic", "en"],
  ["Baraka", "Otieno", "1972-05-21", "desmond-okafor", "Liver test results review", "Ward 2B", "en"],
  ["Fatuma", "Juma", "1986-09-03", "callum-whitfield", "Fever follow-up visit", "Ward 1C", "sw"],
  ["Mohammed", "Ahmed", "1965-01-17", "amara-velloso", "Blood pressure review", "Ward 4B", "en"],
  ["Mohamed", "Ahmed", "1990-12-05", "june-castellanos", "Post-op wound check", "Ward 4B", "sw"],
  ["Mary", "Njeri", "1975-05-12", "priya-santhanam", "Blood sugar follow-up", "Outpatient Clinic", "en"],
  ["Hassan", "Ali", "1970-08-23", "nikolai-brandt", "Heart rhythm check", "Ward 3A", "sw"],
  ["Linet", "Chebet", "1996-04-30", "aveline-rousseau", "Antenatal visit", "Maternity Wing", "en"],
  ["Joyce", "Wambui", "1993-10-09", "yuki-tanabe", "Child's fever follow-up", "Paediatric Clinic", "en"],
  ["Wycliffe", "Mwangi", "1983-06-14", "june-castellanos", "Post-op wound check", "Ward 4B", "en"],
  ["Naomi", "Kiprop", "1988-02-25", "reuben-ashford", "Headache follow-up", "Outpatient Clinic", "sw"],
  ["Ibrahim", "Maina", "1959-07-07", "elias-thornbury", "Shoulder physiotherapy review", "Outpatient Clinic", "en"],
] as const;

const camp = [
  ["Grace", "Wanjiku", "1968-04-02", "priya-santhanam", "Camp referral: blood sugar recheck", "Outpatient Clinic", "en"],
  ["Omar", "Hassan", "1975-09-19", "amara-velloso", "Camp referral: blood pressure recheck", "Outpatient Clinic", "sw"],
  ["Lucy", "Atieno", null, "callum-whitfield", "Camp referral: blood pressure recheck", "Outpatient Clinic", "en"],
  ["Paul", "Kiprono", "1982-01-30", "priya-santhanam", "Camp referral: blood sugar recheck", "Outpatient Clinic", "sw"],
  ["Susan", "Njeri", "1990-06-11", "yuki-tanabe", "Camp referral: routine review", "Outpatient Clinic", "en"],
] as const;

function demoPhone(index: number): string {
  const suffix = String((index * 7919) % 1_000_000).padStart(6, "0");
  return `+2547${String(index).padStart(2, "0")}${suffix}`;
}

export const kenyaPatientSeed: KenyaPatientSeed[] = [...core, ...camp].map((row, index) => ({
  id: `20000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
  firstName: row[0],
  lastName: row[1],
  dateOfBirth: row[2],
  doctorSlug: row[3],
  visitReason: row[4],
  careArea: row[5],
  language: row[6],
  phone: demoPhone(index + 1),
}));
