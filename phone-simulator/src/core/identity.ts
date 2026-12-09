/** The hospital's sender identities as saved on the patient's phone. */
export const GURA = {
  name: "Gura Hospital",
  smsSender: "GURA-HOSP",
  smsThreadId: "gura",
  whatsappChatId: "gura",
  phone: "+254 20 765 4321",
  whatsapp: "+254 709 765 432",
  email: "care@gurahospital.co.ke",
  noReply: "no-reply@gurahospital.co.ke",
  portalHost: "portal.gurahospital.co.ke",
  logo: "/gura-logo.png",
} as const;

export const PORTAL = `https://${GURA.portalHost}`;
