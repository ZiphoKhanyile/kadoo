// supabase/functions/paystack-notify/index.ts
//
// Receives Paystack's webhook (their equivalent of PayFast's ITN). This
// is genuinely different from the old payfast-notify function, not just
// renamed — Paystack signs the raw JSON body with HMAC-SHA512, sent in an
// `x-paystack-signature` header, whereas PayFast signed flat form fields
// with MD5. Different transport (JSON vs form-urlencoded), different
// signature algorithm, different payload shape.
//
// Required config (supabase/config.toml, in this function's section):
//   verify_jwt = false
//   (Paystack calls this directly with no Supabase auth header, same
//   reasoning as payfast-notify.)
//
// Required secrets:
//   PAYSTACK_SECRET_KEY (same one used in create-paystack-payment)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (usually auto-injected)
//
// Before going live: also restrict this endpoint to Paystack's documented
// webhook IP addresses at the network/firewall level if possible —
// signature verification alone is solid, but defense in depth is cheap
// here. Not done in this template.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

// Deno is provided at runtime in the Supabase Functions environment. Declare
// it here for TypeScript to avoid "Cannot find name 'Deno'" during type
// checking/compilation.
declare const Deno: any;

const PAYSTACK_SECRET_KEY = Deno.env.get("PAYSTACK_SECRET_KEY")!;

// HMAC-SHA512 over the raw request body, using the Paystack secret key —
// this is Paystack's documented signing method. Uses Deno's native Web
// Crypto API (no external library needed, unlike PayFast's MD5 which
// required blueimp-md5 since MD5 isn't in SubtleCrypto).
async function computeSignature(rawBody: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  return Array.from(new Uint8Array(signatureBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req: Request) => {
  // Paystack calls this server-to-server, not from a browser — no CORS
  // preflight to handle, unlike create-paystack-payment.
  try {
    // Read the raw body text BEFORE parsing as JSON — the signature is
    // computed over the exact raw bytes Paystack sent. Parsing first and
    // re-stringifying can reorder keys or change whitespace, which would
    // make the signature never match even with the correct secret.
    const rawBody = await req.text();

    const receivedSignature = req.headers.get("x-paystack-signature");
    if (!receivedSignature) {
      console.warn("[paystack-notify] Missing x-paystack-signature header — rejecting");
      return new Response("missing signature", { status: 400 });
    }

    const expectedSignature = await computeSignature(rawBody, PAYSTACK_SECRET_KEY);

    if (receivedSignature !== expectedSignature) {
      console.warn("[paystack-notify] Signature mismatch — rejecting webhook");
      return new Response("invalid signature", { status: 400 });
    }

    const payload = JSON.parse(rawBody);
    const event = payload.event; // e.g. "charge.success", "charge.failed"
    const data = payload.data ?? {};
    const reference = data.reference;
    const amountInCents = data.amount;
    const paystackStatus = data.status; // "success", "failed", etc.

    if (!reference) {
      console.error("[paystack-notify] Webhook missing reference, cannot match a payment");
      return new Response("missing reference", { status: 400 });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: paymentRow, error: findErr } = await supabase
      .from("payments")
      .select("payment_id, chore_id, amount_gross")
      .eq("m_payment_id", reference)
      .single();

    if (findErr || !paymentRow) {
      console.error("[paystack-notify] No matching payment for reference:", reference);
      return new Response("payment not found", { status: 404 });
    }

    // Sanity-check the amount matches what we expected, not just trusting
    // the webhook. Paystack sends amount in cents, same as we sent it.
    const expectedAmountInCents = Math.round(Number(paymentRow.amount_gross) * 100);
    if (Math.abs(Number(amountInCents) - expectedAmountInCents) > 1) {
      console.error("[paystack-notify] Amount mismatch — flagging, not auto-completing");
      await supabase.from("payments").update({
        raw_itn: payload, updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);
      return new Response("amount mismatch", { status: 400 });
    }

    if (event === "charge.success" && paystackStatus === "success") {
      await supabase.from("payments").update({
        pf_payment_id: data.id ? String(data.id) : null, // Paystack's own transaction ID
        status: "complete",
        raw_itn: payload,
        updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);

      // Move the chore into in_progress — same role this played in
      // payfast-notify: the one place outside the RPC functions allowed
      // to change chore status, since it runs with the service role key.
      await supabase.from("chores").update({
        status: "in_progress",
        payment_status: "held",
      }).eq("chore_id", paymentRow.chore_id);
    } else if (event === "charge.failed" || paystackStatus === "failed") {
      await supabase.from("payments").update({
        status: "failed",
        raw_itn: payload,
        updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);
    } else {
      // Other events (e.g. transfer events, subscription events if you
      // ever add those) — just log the raw payload, don't touch status.
      console.log(`[paystack-notify] Unhandled event type: ${event}`);
      await supabase.from("payments").update({
        raw_itn: payload, updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);
    }

    // Paystack expects a 200 response quickly — return one even for
    // "unhandled event" cases above, since a non-2xx makes Paystack retry.
    return new Response("ok", { status: 200 });

  } catch (err) {
    console.error("[paystack-notify] error:", err);
    return new Response("internal error", { status: 500 });
  }
});