"""Gura Care Track B rules, ported 1:1 from src/lib/trackb/{templates,reply-rules,risk-rules}.ts.

Keyword reply triage is a ROUTING classification for staff, never a diagnosis. Red flags get the fixed
emergency instruction, concerns get the approved "a nurse will call" template, and free-form questions
become drafts that staff must approve. Risk thresholds are demo placeholders pending clinician sign-off.
"""
from __future__ import annotations

import re
from typing import Any

HOSPITAL_NAME = "Gura Hospital"
EMERGENCY_NUMBER = "911"

TEMPLATES: dict[str, dict[str, str]] = {
    "discharge_day1": {
        "en": "Hello {name}, this is {hospital}. We hope you are settling in well at home after your discharge. How are you feeling today? Reply to this message, or reply STOP to opt out.",
        "sw": "Habari {name}, huu ni ujumbe kutoka {hospital}. Tunatumaini unaendelea vizuri nyumbani baada ya kuruhusiwa kutoka hospitalini. Unajisikiaje leo? Jibu ujumbe huu, au jibu STOP kuacha kupokea ujumbe.",
        "es": "Hola {name}, le escribimos de {hospital}. Esperamos que se esté recuperando bien en casa después de su alta. ¿Cómo se siente hoy? Responda a este mensaje, o responda STOP para no recibir más mensajes.",
    },
    "discharge_day3": {
        "en": "Hi {name}, checking in from {hospital}. Are you taking your medicines as prescribed and feeling better? Reply 1 if you would like us to book a follow-up visit.",
        "sw": "Habari {name}, tunakujulia hali kutoka {hospital}. Je, unatumia dawa zako kama ulivyoelekezwa na unajisikia vizuri zaidi? Jibu 1 kama ungependa tukupangie miadi ya ufuatiliaji.",
        "es": "Hola {name}, le saludamos de {hospital}. ¿Está tomando sus medicamentos según lo indicado y se siente mejor? Responda 1 si desea que le programemos una cita de seguimiento.",
    },
    "discharge_day7": {
        "en": "Hello {name}, it has been one week since your discharge from {hospital}. We would love to hear how you are doing. Reply 1 to book a follow-up visit.",
        "sw": "Habari {name}, ni wiki moja tangu uruhusiwe kutoka {hospital}. Tungependa kujua unaendeleaje. Jibu 1 kupanga miadi ya ufuatiliaji.",
        "es": "Hola {name}, ha pasado una semana desde su alta de {hospital}. Nos gustaría saber cómo está. Responda 1 para programar una cita de seguimiento.",
    },
    "camp_followup": {
        "en": "Hello {name}, thank you for visiting the {camp} health camp. A nurse would like to go over your screening readings with you. Reply 1 to book a follow-up visit.",
        "sw": "Habari {name}, asante kwa kuhudhuria kambi ya afya ya {camp}. Muuguzi angependa kupitia vipimo vyako pamoja nawe. Jibu 1 kupanga miadi ya ufuatiliaji.",
        "es": "Hola {name}, gracias por asistir a la jornada de salud {camp}. Una enfermera desea revisar con usted los resultados de su evaluación. Responda 1 para programar una cita de seguimiento.",
    },
    "camp_reminder": {
        "en": "Hi {name}, a reminder from {hospital}: reply 1 to book your follow-up visit after the {camp} health camp.",
        "sw": "Habari {name}, ukumbusho kutoka {hospital}: jibu 1 kupanga miadi yako ya ufuatiliaji baada ya kambi ya afya ya {camp}.",
        "es": "Hola {name}, un recordatorio de {hospital}: responda 1 para programar su cita de seguimiento después de la jornada de salud {camp}.",
    },
    "ack_concern": {
        "en": "Thank you for letting us know, {name}. A nurse from {hospital} will call you soon. If your symptoms get worse, call {emergency} or go to the nearest emergency department.",
        "sw": "Asante kwa kutufahamisha, {name}. Muuguzi kutoka {hospital} atakupigia simu hivi karibuni. Dalili zako zikizidi, piga {emergency} au nenda kwenye idara ya dharura iliyo karibu nawe.",
        "es": "Gracias por avisarnos, {name}. Una enfermera de {hospital} le llamará pronto. Si sus síntomas empeoran, llame al {emergency} o acuda al servicio de urgencias más cercano.",
    },
    "emergency": {
        "en": "{name}, this may be an emergency. Please call {emergency} now or go to the nearest emergency department. Our care team has also been alerted.",
        "sw": "{name}, hii inaweza kuwa dharura. Tafadhali piga {emergency} sasa hivi au nenda kwenye idara ya dharura iliyo karibu nawe. Timu yetu ya huduma pia imearifiwa.",
        "es": "{name}, esto puede ser una emergencia. Llame al {emergency} ahora o acuda al servicio de urgencias más cercano. Nuestro equipo de atención también ha sido alertado.",
    },
    "booking_confirmed": {
        "en": "Thank you, {name}. We have received your request and our team will call you to confirm a follow-up visit time.",
        "sw": "Asante, {name}. Tumepokea ombi lako na timu yetu itakupigia simu kuthibitisha muda wa miadi yako ya ufuatiliaji.",
        "es": "Gracias, {name}. Hemos recibido su solicitud y nuestro equipo le llamará para confirmar la hora de su cita de seguimiento.",
    },
    "thanks_positive": {
        "en": "We are glad to hear that, {name}. Thank you for the update. Reply any time if anything changes.",
        "sw": "Tunafurahi kusikia hivyo, {name}. Asante kwa taarifa. Tujibu wakati wowote hali ikibadilika.",
        "es": "Nos alegra saberlo, {name}. Gracias por la información. Responda en cualquier momento si algo cambia.",
    },
    "stop_confirmed": {
        "en": "You will no longer receive follow-up messages from {hospital}. Contact {hospital} if you change your mind.",
        "sw": "Hutapokea tena ujumbe wa ufuatiliaji kutoka {hospital}. Wasiliana na {hospital} ukibadilisha nia.",
        "es": "Ya no recibirá mensajes de seguimiento de {hospital}. Comuníquese con {hospital} si cambia de opinión.",
    },
    "voice_press1": {
        "en": "Hello {name}, this is an automated call from {hospital}. To book a follow-up visit, press 1. To speak with a nurse, press 2. To stop these calls, press 9.",
        "sw": "Habari {name}, hii ni simu ya kiotomatiki kutoka {hospital}. Kupanga miadi ya ufuatiliaji, bonyeza 1. Kuzungumza na muuguzi, bonyeza 2. Kusitisha simu hizi, bonyeza 9.",
        "es": "Hola {name}, esta es una llamada automática de {hospital}. Para programar una cita de seguimiento, marque 1. Para hablar con una enfermera, marque 2. Para dejar de recibir estas llamadas, marque 9.",
    },
    "nurse_callback": {
        "en": "Thank you. A nurse from {hospital} will call you back shortly.",
        "sw": "Asante. Muuguzi kutoka {hospital} atakupigia simu hivi karibuni.",
        "es": "Gracias. Una enfermera de {hospital} le devolverá la llamada en breve.",
    },
}

DRAFT_HOLDING_REPLY = {
    "en": "Thanks for your message, {name}. A member of our care team will review it and contact you shortly.",
    "sw": "Asante kwa ujumbe wako, {name}. Mmoja wa timu yetu ya huduma ataupitia na kuwasiliana nawe hivi karibuni.",
    "es": "Gracias por su mensaje, {name}. Un miembro de nuestro equipo de atención lo revisará y se comunicará con usted pronto.",
}


def _first_name(name: str) -> str:
    return name.split(" ")[0] if name else name


def render_template(key: str, lang: str, name: str, camp: str = "") -> str:
    text = TEMPLATES[key].get(lang) or TEMPLATES[key]["en"]
    return (
        text.replace("{name}", _first_name(name))
        .replace("{hospital}", HOSPITAL_NAME)
        .replace("{emergency}", EMERGENCY_NUMBER)
        .replace("{camp}", camp or "")
    )


def render_draft_holding(lang: str, name: str) -> str:
    return (DRAFT_HOLDING_REPLY.get(lang) or DRAFT_HOLDING_REPLY["en"]).replace("{name}", _first_name(name))


# ---------------- reply triage ----------------
RED_FLAGS = [
    "chest pain", "can't breathe", "cannot breathe", "can not breathe", "short of breath", "unconscious",
    "fainted", "passed out", "heavy bleeding", "bleeding a lot", "seizure", "suicid",
    "maumivu ya kifua", "siwezi kupumua", "nimezimia", "kuzimia", "damu nyingi", "degedege",
    "dolor de pecho", "no puedo respirar", "me desmayé", "desmay", "sangrado", "convulsi",
]
CONCERNS = [
    "dizzy", "pain", "fever", "vomit", "swelling", "swollen", "worse", "headache", "bleeding", "not well",
    "unwell", "sick",
    "kizunguzungu", "maumivu", "homa", "kutapika", "nimevimba", "uvimbe", "sijisikii vizuri", "kichwa kinauma",
    "mgonjwa",
    "mareo", "mareada", "mareado", "dolor", "fiebre", "vómito", "vomito", "hinchaz", "peor",
]
POSITIVE = ["better", "fine", "good", "well", "great", "thank", "vizuri", "sawa", "asante", "nzuri", "mejor",
            "bien", "gracias"]

_NEGATED = re.compile(r"\b(no|hakuna|sin|sina)\s+\w*\s?(pain|maumivu|dolor)")
_QUESTION_START = re.compile(r"^(can|should|is|do|je|puedo|debo)\b")


def _find(text: str, words: list[str]) -> str | None:
    return next((k for k in words if k in text), None)


def classify_reply(raw: str) -> dict[str, Any]:
    text = raw.strip().lower()

    def out(intent: str, sentiment: str, red: bool = False, matched: str | None = None, sev: str | None = None):
        return {"intent": intent, "sentiment": sentiment, "redFlag": red, "matched": matched, "alertSeverity": sev}

    red = _find(text, RED_FLAGS)
    if red:
        return out("emergency", "emergency", True, red, "emergency")
    if text in ("stop", "acha", "baja"):
        return out("stop", "neutral")
    if text == "1":
        return out("book", "neutral")
    if text == "2":
        return out("nurse_call", "neutral", sev="medium")
    concern = _find(text, CONCERNS)
    if concern and not _NEGATED.search(text):
        return out("concern", "concern", False, concern, "high")
    if "?" in text or _QUESTION_START.search(text):
        return out("question", "neutral")
    if _find(text, POSITIVE):
        return out("update", "positive")
    return out("question", "neutral")


# ---------------- camp risk flags (demo placeholder thresholds) ----------------
SYSTOLIC_AT_OR_ABOVE = 140
DIASTOLIC_AT_OR_ABOVE = 90
GLUCOSE_AT_OR_ABOVE = 200


def evaluate_risk_flags(systolic: int | None, diastolic: int | None, glucose: int | None) -> list[dict[str, str]]:
    flags: list[dict[str, str]] = []
    if (systolic is not None and systolic >= SYSTOLIC_AT_OR_ABOVE) or (
        diastolic is not None and diastolic >= DIASTOLIC_AT_OR_ABOVE
    ):
        flags.append({
            "code": "bp",
            "label": "Blood pressure at or above configured threshold",
            "reading": f"{systolic if systolic is not None else '—'}/{diastolic if diastolic is not None else '—'} mmHg",
        })
    if glucose is not None and glucose >= GLUCOSE_AT_OR_ABOVE:
        flags.append({
            "code": "glucose",
            "label": "Glucose at or above configured threshold",
            "reading": f"{glucose} mg/dL",
        })
    return flags
