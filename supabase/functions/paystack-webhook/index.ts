// supabase/functions/paystack-webhook/index.ts
//
// Receives Paystack's webhook events. This is the server-side
// counterpart to create-paystack-payment.
//
// Required config (supabase/config.toml, in this function's section):
//   verify_jwt = false
//   — Paystack calls this directly, with no Supabase auth header.
//
// Required secrets: PAYSTACK_SECRET_KEY, SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY.
//
// Set the webhook URL in your Paystack dashboard → Settings → API Keys &
// Webhooks → Webhook URL:
//   https://<your-project-ref>.supabase.co/functions/v1/paystack-webhook

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const PAYSTACK_SECRET_KEY = Deno.env.get("PAYSTACK_SECRET_KEY")!;

async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

serve(async (req) => {
  try {
    // IMPORTANT: read the raw body text for signature verification BEFORE
    // parsing it as JSON — the signature is computed over the exact raw
    // bytes Paystack sent, not a re-serialized version of the parsed object.
    const rawBody = await req.text();

    const receivedSignature = req.headers.get("x-paystack-signature");
    const expectedSignature = await hmacSha512Hex(PAYSTACK_SECRET_KEY, rawBody);

    if (!receivedSignature || receivedSignature !== expectedSignature) {
      console.warn("[paystack-webhook] Signature mismatch — rejecting");
      return new Response("invalid signature", { status: 400 });
    }

    const event = JSON.parse(rawBody);

    // Only charge.success moves money in this flow. Other event types
    // (e.g. transfer events, refunds) aren't handled yet — extend here
    // if you wire those up later.
    if (event.event !== "charge.success") {
      return new Response("ignored", { status: 200 });
    }

    const reference = event.data?.reference;
    if (!reference) {
      return new Response("missing reference", { status: 400 });
    }

    // Defense in depth: don't just trust the webhook payload, re-verify
    // the transaction directly against Paystack's API using the
    // reference. This protects against a forged/replayed webhook body
    // that somehow still carried a valid-looking signature (e.g. secret
    // key leaked) — the amount/status here come fresh from Paystack, not
    // from what arrived in this request.
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${PAYSTACK_SECRET_KEY}` },
    });
    const verifyData = await verifyRes.json();

    if (!verifyRes.ok || !verifyData.status || verifyData.data?.status !== "success") {
      console.error("[paystack-webhook] Verify call did not confirm success:", verifyData);
      return new Response("verification failed", { status: 400 });
    }

    const confirmedAmountCents = verifyData.data.amount; // Paystack amount is in cents
    const gatewayReference = String(verifyData.data.id);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: paymentRow, error: findErr } = await supabase
      .from("payments")
      .select("payment_id, chore_id, amount_gross, status")
      .eq("m_payment_id", reference)
      .single();

    if (findErr || !paymentRow) {
      console.error("[paystack-webhook] No matching payment for reference:", reference);
      return new Response("payment not found", { status: 404 });
    }

    // Already processed — Paystack retries webhooks, so this must be
    // safe to receive more than once for the same event.
    if (paymentRow.status === "complete") {
      return new Response("already processed", { status: 200 });
    }

    const expectedCents = Math.round(Number(paymentRow.amount_gross) * 100);
    if (Math.abs(confirmedAmountCents - expectedCents) > 1) {
      console.error("[paystack-webhook] Amount mismatch — flagging, not completing", {
        confirmedAmountCents, expectedCents,
      });
      await supabase.from("payments").update({
        raw_itn: event, updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);
      return new Response("amount mismatch", { status: 400 });
    }

    await supabase.from("payments").update({
      gateway_reference: gatewayReference,
      status: "complete",
      raw_itn: event,
      updated_at: new Date().toISOString(),
    }).eq("payment_id", paymentRow.payment_id);

    // Move the chore into in_progress — same as the PayFast version this
    // replaces, this is the one place outside the RPC functions allowed
    // to change chore status, since it runs with the service role key.
    await supabase.from("chores").update({
      status: "in_progress",
      payment_status: "held",
    }).eq("chore_id", paymentRow.chore_id);

    return new Response("ok", { status: 200 });

  } catch (err) {
    console.error("[paystack-webhook] error:", err);
    return new Response("internal error", { status: 500 });
  }
});