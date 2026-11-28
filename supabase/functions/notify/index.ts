// Sends booking emails (customer + agency) via Resend. Called by a DB trigger with {ref}.
// Safe to call publicly: it only reads state from the DB and sends each email at most once (tracked in bookings.log).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const RESEND = Deno.env.get("RESEND_API_KEY");
const FROM = "Jnation 2027 Stays <reservas@premiumsolutions.pt>";
const SITE_DEFAULT = "https://premiumsolutions-pt.github.io/jnation-2027/";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const eur = (n: number) => new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" }).format(+n);
const addDay = (d: string) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const fmtD = (d: string, l: string) => new Date(d + "T12:00:00Z").toLocaleDateString(l === "pt" ? "pt-PT" : "en-GB", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function layout(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:Inter,Arial,sans-serif;color:#111">
<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:14px;padding:28px">
<div style="font-weight:700;font-size:13px;letter-spacing:.04em;color:#2453d6;text-transform:uppercase">Jnation 2027 · Coimbra</div>
<h1 style="font-size:22px;margin:8px 0 16px">${title}</h1>${body}</div>
<p style="font-size:12px;color:#666;line-height:1.5;margin:16px 4px">Pangea, Lda · RNAVT 2887 · NIF 509 439 039<br>Rua General Humberto Delgado, n.º 414, 3030-327 Coimbra · +351 239 718 700</p></div></body></html>`;
}
const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#666;width:42%">${k}</td><td style="padding:6px 0;font-weight:600">${v}</td></tr>`;

function summary(b: any, hotel: any, l: string) {
  const pt = l === "pt";
  const n = b.nights.length;
  const occ = b.occ === "double" ? (pt ? "Duplo" : "Double") : (pt ? "Individual" : "Single");
  return `<table style="width:100%;border-collapse:collapse;font-size:14px">
${row(pt ? "Referência" : "Reference", `<span style="font-family:monospace">${esc(b.ref)}</span>`)}
${row(pt ? "Hotel" : "Hotel", esc(hotel?.name))}
${row("Check-in", fmtD(b.nights[0], l))}
${row("Check-out", fmtD(addDay(b.nights[n - 1]), l))}
${row(pt ? "Noites" : "Nights", String(n))}
${row(pt ? "Quartos" : "Rooms", `${b.rooms} × ${occ}`)}
${row(pt ? "Hóspede" : "Guest", esc(`${b.guest.fname} ${b.guest.lname}`))}
${row("Total", eur(b.total))}
</table>`;
}

function customerMail(kind: string, b: any, hotel: any, s: any, site: string) {
  const l = b.guest?.lang === "pt" ? "pt" : "en", pt = l === "pt";
  const link = `${site}?ref=${encodeURIComponent(b.ref)}&email=${encodeURIComponent(b.email)}#confirm`;
  const btn = (t: string) => `<p style="margin:22px 0"><a href="${link}" style="background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:600;display:inline-block">${t}</a></p>`;
  const tax = pt ? "A taxa turística de Coimbra (2 € por pessoa/noite, máx. 3 noites) é paga diretamente no hotel." : "Coimbra tourist tax (€2 per person/night, max. 3 nights) is paid directly at the hotel.";
  if (kind === "request") return {
    subject: pt ? `Pedido recebido ${b.ref} · Jnation 2027` : `Request received ${b.ref} · Jnation 2027`,
    html: layout(pt ? "Recebemos o seu pedido" : "We received your request",
      `<p>${pt ? `Olá ${esc(b.guest.fname)}, as noites pedidas estão sujeitas a confirmação do hotel. Vamos confirmar e enviar-lhe os dados de pagamento. <b>Ainda não precisa de pagar nada.</b>` : `Hi ${esc(b.guest.fname)}, the nights you asked for are subject to hotel confirmation. We will confirm and send you payment details. <b>No payment is needed yet.</b>`}</p>${summary(b, hotel, l)}<p style="font-size:13px;color:#666">${tax}</p>`),
  };
  if (kind === "pending") {
    const days = s.transferDays ?? 5;
    return {
      subject: pt ? `Dados para pagamento ${b.ref} · Jnation 2027` : `Payment details ${b.ref} · Jnation 2027`,
      html: layout(pt ? "Reserva registada: falta o pagamento" : "Booking held: payment pending",
        `<p>${pt ? `Olá ${esc(b.guest.fname)}, guardámos o seu quarto. Faça a transferência em até <b>${days} dias</b>.` : `Hi ${esc(b.guest.fname)}, your room is on hold. Please make the bank transfer within <b>${days} days</b>.`}</p>
${summary(b, hotel, l)}
<div style="background:#f4f6fd;border-radius:10px;padding:14px 16px;margin:18px 0;font-size:14px">
<table style="width:100%;border-collapse:collapse">
${row(pt ? "Titular" : "Account holder", esc(s.holder))}
${row("IBAN", `<span style="font-family:monospace">${esc(s.iban)}</span>`)}
${row("BIC/SWIFT", `<span style="font-family:monospace">${esc(s.bic)}</span>`)}
${row(pt ? "Valor" : "Amount", eur(b.total))}
${row(pt ? "Descritivo" : "Reference / description", `<span style="font-family:monospace">${esc(b.ref)}</span>`)}
</table></div>
<p style="font-size:14px">${pt ? "As despesas bancárias são integralmente suportadas pelo ordenante (opção <b>OUR</b>). Se chegar um valor inferior, a reserva fica pendente até ao pagamento da diferença." : "All bank charges must be paid by the sender (option <b>OUR</b>). If a lower amount arrives, the booking stays pending until the difference is paid."}</p>
<p style="font-size:14px">${pt ? "Depois de transferir, envie-nos o comprovativo:" : "After the transfer, please upload the receipt:"}</p>${btn(pt ? "Enviar comprovativo" : "Upload receipt")}
<p style="font-size:13px;color:#666">${tax}</p>`),
    };
  }
  if (kind === "paid") return {
    subject: pt ? `Reserva confirmada ${b.ref} · Jnation 2027` : `Booking confirmed ${b.ref} · Jnation 2027`,
    html: layout(pt ? "Pagamento recebido: reserva confirmada" : "Payment received: booking confirmed",
      `<p>${pt ? `Olá ${esc(b.guest.fname)}, recebemos o pagamento. A sua reserva está confirmada.` : `Hi ${esc(b.guest.fname)}, we have received your payment. Your booking is confirmed.`}</p>${summary(b, hotel, l)}
<p style="font-size:14px">${pt ? "A fatura será enviada pela agência em separado." : "The invoice will be sent separately by the agency."}</p><p style="font-size:13px;color:#666">${tax}</p>`),
  };
  return null;
}

function agencyMail(kind: string, b: any, hotel: any, site: string) {
  const what = { created: b.status === "request" ? "Novo PEDIDO (confirmar com o hotel)" : "Nova reserva (aguarda transferência)", proof: "Comprovativo recebido", paid: b.method === "card" ? "Pago com cartão" : "Pago" }[kind];
  return {
    subject: `[Jnation] ${what} · ${b.ref} · ${b.guest.fname} ${b.guest.lname}`,
    html: layout(esc(what), `${summary(b, hotel, "pt")}
<table style="width:100%;border-collapse:collapse;font-size:14px">${row("Email", esc(b.email))}${row("Telefone", esc(b.guest.phone))}${row("País", esc(b.guest.country))}${row("Método", b.method === "card" ? "Cartão" : "Transferência")}${row("Recebido", eur(b.received))}</table>
<p style="margin:22px 0"><a href="${site}#admin" style="background:#111;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:600;display:inline-block">Abrir painel</a></p>`),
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
