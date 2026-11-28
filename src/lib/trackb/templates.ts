/**
 * Gura Care central template + translation module (English, Swahili, Spanish).
 *
 * Only these approved templates may auto-send. Anything free-form or
 * clinically adjacent becomes a staff-reviewed draft instead.
 *
 * Swahili and Spanish copy should be reviewed by a native speaker before any
 * real-patient use.
 */
import type { Language, TemplateKey } from "@/lib/trackb/types";

/** Hospital identity is configurable (integration plan §8). Gura is a US demo, so 911. */
export const TRACKB_CONFIG = {
  hospitalName: "Gura Hospital",
  emergencyNumber: "911",
} as const;

export const LANGUAGES: { value: Language; label: string; native: string }[] = [
  { value: "en", label: "English", native: "English" },
  { value: "sw", label: "Swahili", native: "Kiswahili" },
  { value: "es", label: "Spanish", native: "Español" },
];

export function languageLabel(lang: Language) {
  return LANGUAGES.find((l) => l.value === lang)?.label ?? lang;
}

type TemplateDef = { label: string; text: Record<Language, string> };

export const TEMPLATES: Record<TemplateKey, TemplateDef> = {
  discharge_day1: {
    label: "Discharge · day 1 check-in",
    text: {
      en: "Hello {name}, this is {hospital}. We hope you are settling in well at home after your discharge. How are you feeling today? Reply to this message, or reply STOP to opt out.",
      sw: "Habari {name}, huu ni ujumbe kutoka {hospital}. Tunatumaini unaendelea vizuri nyumbani baada ya kuruhusiwa kutoka hospitalini. Unajisikiaje leo? Jibu ujumbe huu, au jibu STOP kuacha kupokea ujumbe.",
      es: "Hola {name}, le escribimos de {hospital}. Esperamos que se esté recuperando bien en casa después de su alta. ¿Cómo se siente hoy? Responda a este mensaje, o responda STOP para no recibir más mensajes.",
    },
  },
  discharge_day3: {
    label: "Discharge · day 3 check-in",
    text: {
      en: "Hi {name}, checking in from {hospital}. Are you taking your medicines as prescribed and feeling better? Reply 1 if you would like us to book a follow-up visit.",
      sw: "Habari {name}, tunakujulia hali kutoka {hospital}. Je, unatumia dawa zako kama ulivyoelekezwa na unajisikia vizuri zaidi? Jibu 1 kama ungependa tukupangie miadi ya ufuatiliaji.",
      es: "Hola {name}, le saludamos de {hospital}. ¿Está tomando sus medicamentos según lo indicado y se siente mejor? Responda 1 si desea que le programemos una cita de seguimiento.",
    },
  },
  discharge_day7: {
    label: "Discharge · day 7 check-in",
    text: {
      en: "Hello {name}, it has been one week since your discharge from {hospital}. We would love to hear how you are doing. Reply 1 to book a follow-up visit.",
      sw: "Habari {name}, ni wiki moja tangu uruhusiwe kutoka {hospital}. Tungependa kujua unaendeleaje. Jibu 1 kupanga miadi ya ufuatiliaji.",
      es: "Hola {name}, ha pasado una semana desde su alta de {hospital}. Nos gustaría saber cómo está. Responda 1 para programar una cita de seguimiento.",
    },
  },
  camp_followup: {
    label: "Camp · follow-up invitation",
    text: {
      en: "Hello {name}, thank you for visiting the {camp} health camp. A nurse would like to go over your screening readings with you. Reply 1 to book a follow-up visit.",
      sw: "Habari {name}, asante kwa kuhudhuria kambi ya afya ya {camp}. Muuguzi angependa kupitia vipimo vyako pamoja nawe. Jibu 1 kupanga miadi ya ufuatiliaji.",
      es: "Hola {name}, gracias por asistir a la jornada de salud {camp}. Una enfermera desea revisar con usted los resultados de su evaluación. Responda 1 para programar una cita de seguimiento.",
    },
  },
  camp_reminder: {
    label: "Camp · reminder",
    text: {
      en: "Hi {name}, a reminder from {hospital}: reply 1 to book your follow-up visit after the {camp} health camp.",
      sw: "Habari {name}, ukumbusho kutoka {hospital}: jibu 1 kupanga miadi yako ya ufuatiliaji baada ya kambi ya afya ya {camp}.",
      es: "Hola {name}, un recordatorio de {hospital}: responda 1 para programar su cita de seguimiento después de la jornada de salud {camp}.",
    },
  },
  ack_concern: {
    label: "Acknowledge concern · nurse will call",
    text: {
      en: "Thank you for letting us know, {name}. A nurse from {hospital} will call you soon. If your symptoms get worse, call {emergency} or go to the nearest emergency department.",
      sw: "Asante kwa kutufahamisha, {name}. Muuguzi kutoka {hospital} atakupigia simu hivi karibuni. Dalili zako zikizidi, piga {emergency} au nenda kwenye idara ya dharura iliyo karibu nawe.",
      es: "Gracias por avisarnos, {name}. Una enfermera de {hospital} le llamará pronto. Si sus síntomas empeoran, llame al {emergency} o acuda al servicio de urgencias más cercano.",
    },
  },
  emergency: {
    label: "Emergency instruction",
    text: {
      en: "{name}, this may be an emergency. Please call {emergency} now or go to the nearest emergency department. Our care team has also been alerted.",
      sw: "{name}, hii inaweza kuwa dharura. Tafadhali piga {emergency} sasa hivi au nenda kwenye idara ya dharura iliyo karibu nawe. Timu yetu ya huduma pia imearifiwa.",
      es: "{name}, esto puede ser una emergencia. Llame al {emergency} ahora o acuda al servicio de urgencias más cercano. Nuestro equipo de atención también ha sido alertado.",
    },
  },
  booking_confirmed: {
    label: "Booking request received",
    text: {
      en: "Thank you, {name}. We have received your request and our team will call you to confirm a follow-up visit time.",
      sw: "Asante, {name}. Tumepokea ombi lako na timu yetu itakupigia simu kuthibitisha muda wa miadi yako ya ufuatiliaji.",
      es: "Gracias, {name}. Hemos recibido su solicitud y nuestro equipo le llamará para confirmar la hora de su cita de seguimiento.",
    },
  },
  thanks_positive: {
    label: "Thanks for positive update",
    text: {
      en: "We are glad to hear that, {name}. Thank you for the update. Reply any time if anything changes.",
      sw: "Tunafurahi kusikia hivyo, {name}. Asante kwa taarifa. Tujibu wakati wowote hali ikibadilika.",
      es: "Nos alegra saberlo, {name}. Gracias por la información. Responda en cualquier momento si algo cambia.",
    },
  },
  stop_confirmed: {
    label: "Opt-out confirmation",
    text: {
      en: "You will no longer receive follow-up messages from {hospital}. Contact {hospital} if you change your mind.",
      sw: "Hutapokea tena ujumbe wa ufuatiliaji kutoka {hospital}. Wasiliana na {hospital} ukibadilisha nia.",
      es: "Ya no recibirá mensajes de seguimiento de {hospital}. Comuníquese con {hospital} si cambia de opinión.",
    },
  },
  voice_press1: {
    label: "Voice · press-1 menu",
    text: {
      en: "Hello {name}, this is an automated call from {hospital}. To book a follow-up visit, press 1. To speak with a nurse, press 2. To stop these calls, press 9.",
      sw: "Habari {name}, hii ni simu ya kiotomatiki kutoka {hospital}. Kupanga miadi ya ufuatiliaji, bonyeza 1. Kuzungumza na muuguzi, bonyeza 2. Kusitisha simu hizi, bonyeza 9.",
      es: "Hola {name}, esta es una llamada automática de {hospital}. Para programar una cita de seguimiento, marque 1. Para hablar con una enfermera, marque 2. Para dejar de recibir estas llamadas, marque 9.",
    },
  },
  nurse_callback: {
    label: "Voice · nurse callback",
    text: {
      en: "Thank you. A nurse from {hospital} will call you back shortly.",
      sw: "Asante. Muuguzi kutoka {hospital} atakupigia simu hivi karibuni.",
      es: "Gracias. Una enfermera de {hospital} le devolverá la llamada en breve.",
    },
  },
};

export function renderTemplate(
  key: TemplateKey,
  lang: Language,
  vars: { name: string; camp?: string },
) {
  const def = TEMPLATES[key];
  const firstName = vars.name.split(" ")[0] ?? vars.name;
  return def.text[lang]
    .replaceAll("{name}", firstName)
    .replaceAll("{hospital}", TRACKB_CONFIG.hospitalName)
    .replaceAll("{emergency}", TRACKB_CONFIG.emergencyNumber)
    .replaceAll("{camp}", vars.camp ?? "");
}

/**
 * Holding reply used to pre-fill a draft for free-form questions. It is NOT
 * an approved auto-send template: staff must edit/approve it first.
 */
export const DRAFT_HOLDING_REPLY: Record<Language, string> = {
  en: "Thanks for your message, {name}. A member of our care team will review it and contact you shortly.",
  sw: "Asante kwa ujumbe wako, {name}. Mmoja wa timu yetu ya huduma ataupitia na kuwasiliana nawe hivi karibuni.",
  es: "Gracias por su mensaje, {name}. Un miembro de nuestro equipo de atención lo revisará y se comunicará con usted pronto.",
};

export function renderDraftHolding(lang: Language, name: string) {
  return DRAFT_HOLDING_REPLY[lang].replaceAll(
    "{name}",
    name.split(" ")[0] ?? name,
  );
}

/** Patient-facing UI strings used by the simulated phone. */
export const PHONE_UI: Record<
  Language,
  {
    replyPlaceholder: string;
    send: string;
    incomingCall: string;
    pressKey: string;
    noMessages: string;
  }
> = {
  en: {
    replyPlaceholder: "Type a reply…",
    send: "Send",
    incomingCall: "Incoming call",
    pressKey: "Press a key",
    noMessages: "No messages yet",
  },
  sw: {
    replyPlaceholder: "Andika jibu…",
    send: "Tuma",
    incomingCall: "Simu inayoingia",
    pressKey: "Bonyeza kitufe",
    noMessages: "Hakuna ujumbe bado",
  },
  es: {
    replyPlaceholder: "Escriba una respuesta…",
    send: "Enviar",
    incomingCall: "Llamada entrante",
    pressKey: "Marque una tecla",
    noMessages: "Aún no hay mensajes",
  },
};

/** Scripted replies offered in the simulator (spec §5.5). */
export const SCRIPTED_REPLIES: Record<
  Language,
  { label: string; body: string }[]
> = {
  en: [
    { label: "Concern", body: "I am still feeling dizzy" },
    { label: "Book", body: "1" },
    { label: "Doing well", body: "Feeling much better, thank you" },
    { label: "Question", body: "Can I take ibuprofen with my new tablets?" },
    { label: "Red flag", body: "I have chest pain and can't breathe" },
    { label: "Opt out", body: "STOP" },
  ],
  sw: [
    { label: "Wasiwasi", body: "Bado ninahisi kizunguzungu" },
    { label: "Panga miadi", body: "1" },
    { label: "Niko sawa", body: "Najisikia vizuri zaidi, asante" },
    { label: "Swali", body: "Je, naweza kunywa panadol pamoja na dawa mpya?" },
    { label: "Dharura", body: "Nina maumivu ya kifua na siwezi kupumua" },
    { label: "Acha", body: "STOP" },
  ],
  es: [
    { label: "Inquietud", body: "Todavía me siento mareada" },
    { label: "Cita", body: "1" },
    { label: "Bien", body: "Me siento mucho mejor, gracias" },
    {
      label: "Pregunta",
      body: "¿Puedo tomar ibuprofeno con mis nuevas pastillas?",
    },
    { label: "Emergencia", body: "Tengo dolor de pecho y no puedo respirar" },
    { label: "Baja", body: "STOP" },
  ],
};
