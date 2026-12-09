import { PORTAL } from "@/core/identity";
import type { PatientProfile } from "@/core/types";

/**
 * Synthetic visit data used by the demo scenarios and the in-phone portal
 * pages. Mirrors the Scenario 1 flow from the system design notes: one
 * ticket, step payments in KES, no cash.
 */
export interface Visit {
  ticket: string;
  doctor: string;
  specialty: string;
  room: string;
  campus: string;
  appointmentAt: Date;
  consultationFee: number;
  labRef: string;
  labTests: { name: string; price: number; plain: string; result: string; flag: "normal" | "attention" }[];
  medRef: string;
  meds: { name: string; dose: string; qty: number; price: number }[];
  noShowCredit: number;
}

export interface ScenarioCtx {
  patient: PatientProfile;
  visit: Visit;
}

export const DEMO_PATIENT: PatientProfile = {
  id: null,
  fullName: "Amina Wanjiru",
  firstName: "Amina",
  phone: "+254712345679",
  email: null,
  nextAppointment: null,
  live: false,
};

function defaultAppointment(): Date {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(10, 30, 0, 0);
  return date;
}

export function buildVisit(patient: PatientProfile): Visit {
  const upcoming = patient.nextAppointment ? new Date(patient.nextAppointment.at) : null;
  return {
    ticket: "GH-2026-0142",
    doctor: "Dr. Achieng Otieno",
    specialty: "General medicine",
    room: "Consultation room 4",
    campus: patient.nextAppointment?.campus || "Gura Hospital, Nairobi",
    appointmentAt: upcoming && upcoming.getTime() > Date.now() ? upcoming : defaultAppointment(),
    consultationFee: 1500,
    labRef: "LAB-0142",
    labTests: [
      {
        name: "Full blood count",
        price: 1200,
        plain: "Checks your red cells, white cells and platelets.",
        result: "Within the normal range.",
        flag: "normal",
      },
      {
        name: "Malaria rapid test",
        price: 800,
        plain: "Looks for malaria parasites in your blood.",
        result: "Negative: no malaria was found.",
        flag: "normal",
      },
      {
        name: "Random blood sugar",
        price: 500,
        plain: "Measures the sugar in your blood right now.",
        result: "Slightly high (8.4 mmol/L). Your doctor will advise on diet and a follow-up test.",
        flag: "attention",
      },
    ],
    medRef: "MED-0142",
    meds: [
      { name: "Paracetamol 500 mg", dose: "2 tablets, 3 times a day for 3 days", qty: 18, price: 180 },
      { name: "Oral rehydration salts", dose: "1 sachet in 1 litre of water, sip through the day", qty: 4, price: 160 },
      { name: "Vitamin B complex", dose: "1 tablet daily for 14 days", qty: 14, price: 420 },
    ],
    noShowCredit: 1500,
  };
}

export function buildContext(patient: PatientProfile): ScenarioCtx {
  return { patient, visit: buildVisit(patient) };
}

export const labTotal = (visit: Visit) => visit.labTests.reduce((sum, test) => sum + test.price, 0);
export const medTotal = (visit: Visit) => visit.meds.reduce((sum, med) => sum + med.price, 0);

export const urls = {
  portal: () => `${PORTAL}/`,
  ticket: (visit: Visit) => `${PORTAL}/ticket/${visit.ticket}`,
  reschedule: (visit: Visit) => `${PORTAL}/reschedule/${visit.ticket}`,
  pay: (ref: string) => `${PORTAL}/pay/${ref}`,
  results: (visit: Visit) => `${PORTAL}/results/${visit.ticket}`,
  plan: (visit: Visit) => `${PORTAL}/plan/${visit.ticket}`,
  doc: (id: string) => `${PORTAL}/doc/${id}`,
  rate: (visit: Visit) => `${PORTAL}/rate/${visit.ticket}`,
  balance: () => `${PORTAL}/balance`,
};

export function formatAppointment(date: Date): string {
  return date.toLocaleString("en-KE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
