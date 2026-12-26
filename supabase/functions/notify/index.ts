// Sends booking emails (customer + agency) via Resend. Called by a DB trigger with {ref}.
// Safe to call publicly: it only reads state from the DB and sends each email at most once (tracked in bookings.log).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { terms, termsTitle } from "./terms.ts";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const RESEND = Deno.env.get("RESEND_API_KEY");
const FROM = "Jnation 2027 Stays <reservas@premiumsolutions.pt>";
const SITE_DEFAULT = "https://premiumsolutions-pt.github.io/jnation-2027/";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const eur = (n: number) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(+n);
const addDay = (d: string) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const LOC: Record<string, string> = { en: "en-GB", pt: "pt-PT", es: "es-ES", fr: "fr-FR" };
const fmtD = (d: string, l: string) => new Date(d + "T12:00:00Z").toLocaleDateString(LOC[l] || "en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// Customer email texts. {n} = first name, {d} = days.
const M: Record<string, Record<string, string>> = {
  en: { ref: "Reference", hotel: "Hotel", nights: "Nights", rooms: "Rooms", guest: "Guest", single: "Single", double: "Double",
    tax: "Coimbra tourist tax (€2 per person/night, max. 3 nights) is paid directly at the hotel.",
    reqS: "Request received", reqT: "We received your request",
    reqP: "Hi {n}, the nights you asked for are subject to hotel confirmation. We will confirm and send you payment details. <b>No payment is needed yet.</b>",
    penS: "Payment details", penT: "Booking held: payment pending", penP: "Hi {n}, your room is on hold. Please make the bank transfer within <b>{d} days</b>.",
    holder: "Account holder", amount: "Amount", desc: "Reference / description",
    fees: "All bank charges must be paid by the sender (option <b>OUR</b>). If a lower amount arrives, the booking stays pending until the difference is paid.",
    after: "After the transfer, please upload the receipt:", upload: "Upload receipt",
    paidS: "Booking confirmed", paidT: "Payment received: booking confirmed", paidP: "Hi {n}, we have received your payment. Your booking is confirmed.",
    inv: "The invoice will be sent separately by the agency." },
  pt: { ref: "Referência", hotel: "Hotel", nights: "Noites", rooms: "Quartos", guest: "Hóspede", single: "Individual", double: "Duplo",
    tax: "A taxa turística de Coimbra (2 € por pessoa/noite, máx. 3 noites) é paga diretamente no hotel.",
    reqS: "Pedido recebido", reqT: "Recebemos o seu pedido",
    reqP: "Olá {n}, as noites pedidas estão sujeitas a confirmação do hotel. Vamos confirmar e enviar-lhe os dados de pagamento. <b>Ainda não precisa de pagar nada.</b>",
    penS: "Dados para pagamento", penT: "Reserva registada: falta o pagamento", penP: "Olá {n}, guardámos o seu quarto. Faça a transferência em até <b>{d} dias</b>.",
    holder: "Titular", amount: "Valor", desc: "Descritivo",
    fees: "As despesas bancárias são integralmente suportadas pelo ordenante (opção <b>OUR</b>). Se chegar um valor inferior, a reserva fica pendente até ao pagamento da diferença.",
    after: "Depois de transferir, envie-nos o comprovativo:", upload: "Enviar comprovativo",
    paidS: "Reserva confirmada", paidT: "Pagamento recebido: reserva confirmada", paidP: "Olá {n}, recebemos o pagamento. A sua reserva está confirmada.",
    inv: "A fatura será enviada pela agência em separado." },
  es: { ref: "Referencia", hotel: "Hotel", nights: "Noches", rooms: "Habitaciones", guest: "Huésped", single: "Individual", double: "Doble",
    tax: "La tasa turística de Coimbra (2 € por persona/noche, máx. 3 noches) se paga directamente en el hotel.",
    reqS: "Solicitud recibida", reqT: "Hemos recibido su solicitud",
    reqP: "Hola {n}, las noches solicitadas están sujetas a la confirmación del hotel. Lo confirmaremos y le enviaremos los datos de pago. <b>Todavía no tiene que pagar nada.</b>",
    penS: "Datos de pago", penT: "Reserva retenida: pago pendiente", penP: "Hola {n}, hemos reservado su habitación. Haga la transferencia en un plazo de <b>{d} días</b>.",
    holder: "Titular", amount: "Importe", desc: "Concepto",
    fees: "Todos los gastos bancarios corren a cargo del ordenante (opción <b>OUR</b>). Si llega un importe inferior, la reserva queda pendiente hasta que se pague la diferencia.",
    after: "Después de la transferencia, envíenos el justificante:", upload: "Subir justificante",
    paidS: "Reserva confirmada", paidT: "Pago recibido: reserva confirmada", paidP: "Hola {n}, hemos recibido su pago. Su reserva está confirmada.",
    inv: "La agencia le enviará la factura por separado." },
  fr: { ref: "Référence", hotel: "Hôtel", nights: "Nuits", rooms: "Chambres", guest: "Client", single: "Individuelle", double: "Double",
    tax: "La taxe de séjour de Coimbra (2 € par personne/nuit, max. 3 nuits) se paie directement à l'hôtel.",
    reqS: "Demande reçue", reqT: "Nous avons bien reçu votre demande",
    reqP: "Bonjour {n}, les nuits demandées sont soumises à la confirmation de l'hôtel. Nous vous confirmerons la disponibilité et vous enverrons les informations de paiement. <b>Aucun paiement n'est encore nécessaire.</b>",
    penS: "Informations de paiement", penT: "Réservation bloquée : paiement en attente", penP: "Bonjour {n}, votre chambre est bloquée. Merci d'effectuer le virement sous <b>{d} jours</b>.",
    holder: "Titulaire du compte", amount: "Montant", desc: "Libellé",
    fees: "Tous les frais bancaires sont à la charge de l'émetteur (option <b>OUR</b>). Si un montant inférieur arrive, la réservation reste en attente jusqu'au paiement de la différence.",
    after: "Après le virement, merci de nous envoyer le justificatif :", upload: "Envoyer le justificatif",
    paidS: "Réservation confirmée", paidT: "Paiement reçu : réservation confirmée", paidP: "Bonjour {n}, nous avons bien reçu votre paiement. Votre réservation est confirmée.",
    inv: "La facture vous sera envoyée séparément par l'agence." },
};

const GOLD = "#a8834a", NAVY = "#0f1b2d";
function layout(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#f2eee6;font-family:Inter,Arial,sans-serif;color:#14202f">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:${NAVY};padding:18px 28px;color:#d4b27a;font-size:12px;letter-spacing:.18em;text-transform:uppercase;font-weight:600">Jnation 2027 · Coimbra</div>
<div style="background:#fff;padding:28px">
<h1 style="font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:26px;margin:0 0 16px;color:${NAVY}">${title}</h1>${body}</div>
<p style="font-size:12px;color:#666;line-height:1.5;margin:16px 4px">Pangea, Lda · RNAVT 2887 · NIF 509 439 039<br>Rua General Humberto Delgado, n.º 414, 3030-327 Coimbra · +351 239 718 700</p></div></body></html>`;
}
const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#666;width:42%">${k}</td><td style="padding:6px 0;font-weight:600">${v}</td></tr>`;

function summary(b: any, hotel: any, l: string) {
  const T = M[l] || M.en;
  const n = b.nights.length;
  const occ = b.occ === "double" ? T.double : T.single;
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
${row(T.ref, `<span style="font-family:monospace">${esc(b.ref)}</span>`)}
${row(T.hotel, esc(hotel?.name))}
${row("Check-in", fmtD(b.nights[0], l))}
${row("Check-out", fmtD(addDay(b.nights[n - 1]), l))}
${row(T.nights, String(n))}
${row(T.rooms, `${b.rooms} × ${occ}`)}
${row(T.guest, esc(`${b.guest.fname} ${b.guest.lname}`))}
${row("Total", eur(b.total))}
</table>`;
}

// Full general conditions at the end of every customer email (section 5 shows only the booked hotel's cancellation terms).
function termsHtml(hotel: any, s: any, l: string) {
  const li = (x: string) => x.replaceAll("<ul>", '<ul style="margin:6px 0;padding-left:18px">').replaceAll("<a ", `<a style="color:${GOLD}" `);
  return `<div style="border-top:1px solid #e3dccd;margin-top:28px;padding-top:18px;font-size:12px;line-height:1.55;color:#555">
<h2 style="font-family:Georgia,'Times New Roman',serif;font-weight:normal;font-size:19px;margin:0 0 10px;color:${NAVY}">${termsTitle(l)}</h2>
${terms(s, hotel ? [{ ...hotel, public: true }] : [], l).map(([t, x]) => `<p style="margin:12px 0 2px;font-weight:600;color:#14202f">${t}</p><div>${li(x)}</div>`).join("\n")}</div>`;
}

function customerMail(kind: string, b: any, hotel: any, s: any, site: string) {
  const l = M[b.guest?.lang] ? b.guest.lang : "en", T = M[l];
  const fill = (x: string) => x.replace("{n}", esc(b.guest.fname)).replace("{d}", String(s.transferDays ?? 5));
  const link = `${site}?ref=${encodeURIComponent(b.ref)}&email=${encodeURIComponent(b.email)}#confirm`;
  const btn = (t: string) => `<p style="margin:22px 0"><a href="${link}" style="background:${GOLD};color:#fff;text-decoration:none;padding:13px 24px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;font-size:13px;display:inline-block">${t}</a></p>`;
  const tax = `<p style="font-size:13px;color:#666">${T.tax}</p>${termsHtml(hotel, s, l)}`;
  if (kind === "request") return {
    subject: `${T.reqS} ${b.ref} · Jnation 2027`,
    html: layout(T.reqT, `<p>${fill(T.reqP)}</p>${summary(b, hotel, l)}${tax}`),
  };
  if (kind === "pending") return {
    subject: `${T.penS} ${b.ref} · Jnation 2027`,
    html: layout(T.penT, `<p>${fill(T.penP)}</p>
${summary(b, hotel, l)}
<div style="background:#f5eddf;padding:14px 16px;margin:18px 0;font-size:14px">
<table style="width:100%;border-collapse:collapse">
${row(T.holder, esc(s.holder))}
${row("IBAN", `<span style="font-family:monospace">${esc(s.iban)}</span>`)}
${row("BIC/SWIFT", `<span style="font-family:monospace">${esc(s.bic)}</span>`)}
${row(T.amount, eur(b.total))}
${row(T.desc, `<span style="font-family:monospace">${esc(b.ref)}</span>`)}
</table></div>
<p style="font-size:14px">${T.fees}</p>
<p style="font-size:14px">${T.after}</p>${btn(T.upload)}${tax}`),
  };
  if (kind === "paid") return {
    subject: `${T.paidS} ${b.ref} · Jnation 2027`,
    html: layout(T.paidT, `<p>${fill(T.paidP)}</p>${summary(b, hotel, l)}<p style="font-size:14px">${T.inv}</p>${tax}`),
  };
  return null;
}

function agencyMail(kind: string, b: any, hotel: any, site: string) {
  const what = { created: b.status === "request" ? "Novo PEDIDO (confirmar com o hotel)" : "Nova reserva (aguarda transferência)", proof: "Comprovativo recebido", paid: b.method === "card" ? "Pago com cartão" : "Pago" }[kind];
  return {
    subject: `[Jnation] ${what} · ${b.ref} · ${b.guest.fname} ${b.guest.lname}`,
    html: layout(esc(what), `${summary(b, hotel, "pt")}
<table style="width:100%;border-collapse:collapse;font-size:14px">${row("Email", esc(b.email))}${row("Telefone", esc(b.guest.phone))}${row("País", esc(b.guest.country))}${row("Método", b.method === "card" ? "Cartão" : "Transferência")}${row("Recebido", eur(b.received))}</table>
<p style="margin:22px 0"><a href="${site}#admin" style="background:${GOLD};color:#fff;text-decoration:none;padding:13px 24px;font-weight:600;display:inline-block">Abrir painel</a></p>`),
  };
}

async function send(to: string, m: { subject: string; html: string }, replyTo: string) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [to], reply_to: replyTo, subject: m.subject, html: m.html }),
  });
  if (!r.ok) throw new Error(`resend ${r.status}: ${await r.text()}`);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  if (!RESEND) return Response.json({ skipped: "RESEND_API_KEY not set" });
  const { ref } = await req.json().catch(() => ({}));
  if (!ref) return Response.json({ error: "ref" }, { status: 400 });
  const { data: b } = await SB.from("bookings").select("*").eq("ref", ref).maybeSingle();
  if (!b) return Response.json({ error: "not_found" }, { status: 404 });
  const { data: st } = await SB.from("settings").select("data").eq("id", 1).single();
  const s = st!.data;
  const { data: h } = await SB.from("hotels").select("data").eq("id", b.hotel_id).single();
  const hotel = h?.data;
  const site = s.siteUrl || SITE_DEFAULT;
  const agency = s.notifyEmail || s.email;
  b.guest = { ...b.guest, email: b.email };
  const done = new Set((b.log || []).map((e: any) => e.event));
  const todo: { key: string; to: string; m: any }[] = [];
  // customer
  const ck = b.status === "pending" && b.method === "card" ? null : b.status;
  if (ck && ["request", "pending", "paid"].includes(ck)) { const m = customerMail(ck, b, hotel, s, site); if (m) todo.push({ key: `mail:cust-${ck}`, to: b.email, m }); }
  // agency
  if (b.method === "transfer") todo.push({ key: "mail:agency-created", to: agency, m: agencyMail("created", b, hotel, site) });
  if (b.proof_path) todo.push({ key: "mail:agency-proof", to: agency, m: agencyMail("proof", b, hotel, site) });
  if (b.status === "paid") todo.push({ key: "mail:agency-paid", to: agency, m: agencyMail("paid", b, hotel, site) });
  const sent: any[] = [];
  for (const t of todo) {
    if (done.has(t.key)) continue;
    try { await send(t.to, t.m, s.email); sent.push({ at: new Date().toISOString(), event: t.key, to: t.to }); }
    catch (e) { sent.push({ at: new Date().toISOString(), event: "mail-error", key: t.key, error: String(e).slice(0, 300) }); }
  }
  if (sent.length) {
    const { data: cur } = await SB.from("bookings").select("log").eq("ref", ref).single();
    await SB.from("bookings").update({ log: [...(cur?.log || []), ...sent] }).eq("ref", ref);
  }
  return Response.json({ sent: sent.map((x) => x.event) });
});
