/** Gura Care Connect — shapes from docs/hackathon/care-contract.md. Fictional data only. */

export type Severity = "high" | "medium";

export type DemoPatient = {
  patient_id: string;
  name: string;
  mrn: string;
  doctor_name: string;
  doctor_specialty: string;
  visit_reason: string;
  ward: string;
};

export type DemoDoctor = {
  provider_id: string;
  name: string;
  specialty: string;
  patient_count: number;
  open_alerts: number;
};

export type PatientSession = {
  access_token: string;
  token_type: string;
  role: "patient";
  patient_id: string;
};

export type DoctorSession = {
  access_token: string;
  token_type: string;
  role: "physician";
  provider_id: string;
  name: string;
};

export type CareMe = {
  patient: { id: string; name: string; mrn: string };
  doctor: { provider_id: string; name: string; specialty: string };
  visit_reason: string;
  ward: string;
};

export type CareMessage = {
  id: string;
  patient_id: string;
  provider_id: string;
  sender: "patient" | "doctor" | "system";
  kind: "chat" | "wellness" | "ai_draft";
  status: "sent" | "draft" | "rejected";
  body: string;
  created_at: string;
  approved_by: string | null;
  /** Doctor-facing only: emergency categories detected in a patient chat message (computed on read). */
  safety_flags?: string[];
};

export type RedFlag = { code: string; label: string; severity: Severity };

export type CareAlert = {
  id: string;
  patient_id: string;
  patient_name: string;
  severity: Severity;
  reasons: RedFlag[];
  status: "open" | "acknowledged" | "resolved";
  created_at: string;
  wellness_check_id: string | null;
};

export type WellnessOption = string | { value: string; label?: string; label_sw?: string };

export type WellnessQuestion = {
  id: string;
  text: string;
  text_sw: string;
  type: "choice" | "scale" | "yesno" | "text";
  options?: WellnessOption[];
};

export type WellnessAnswer = string | number;

export type WellnessSubmitResult = { check_id: string; message: string };

export type DoctorPatientRow = {
  patient_id: string;
  name: string;
  mrn: string;
  visit_reason: string;
  ward: string;
  last_message: string | null;
  last_message_at: string | null;
  unread: number;
  open_alerts: number;
  max_severity: Severity | null;
  /** True when any recent patient chat message carries safety_flags. */
  chat_safety_flag?: boolean;
};

export type WellnessCheckRecord = {
  id: string;
  answers: Record<string, WellnessAnswer>;
  red_flags?: RedFlag[];
  created_at: string;
};

export type DoctorPatientDetail = {
  patient: {
    id: string;
    name: string;
    mrn: string;
    phone?: string | null;
    date_of_birth?: string | null;
    sex?: string | null;
    [k: string]: unknown;
  };
  assignment: {
    visit_reason?: string;
    visit_date?: string | null;
    ward?: string;
    [k: string]: unknown;
  } | null;
  messages: CareMessage[];
  wellness_checks: WellnessCheckRecord[];
  alerts: CareAlert[];
};

export type NamesakePatient = {
  patient_id: string;
  name: string;
  mrn: string;
  ward?: string | null;
  doctor_name?: string | null;
};

/** GET /care/doctor/patients/{id}/brief (docs/hackathon/ai-layer.md). Never a diagnosis. */
export type ClinicianBrief = {
  mode: "rules" | "live" | string;
  brief: string;
  namesakes?: number;
  namesake_patients?: NamesakePatient[];
  generated_at?: string;
};
