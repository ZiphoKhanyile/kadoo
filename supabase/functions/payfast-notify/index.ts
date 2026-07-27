// supabase/functions/payfast-notify/index.ts
//
// Receives PayFast's ITN (Instant Transaction Notification) webhook.
// This is the server-side counterpart to create-payfast-payment.
//
// ⚠️ PORT YOUR SPOTLESS FIX IN HERE. You already debugged this exact
// class of problem on Spotless's payfast-notify function:
//   - config.toml needs `verify_jwt = false` for this function (PayFast
//     calls it directly, with no Supabase auth header)
//   - passphrase must match exactly what's configured in your PayFast
//     merchant dashboard, not just the .env value
//   - PayFast sends `application/x-www-form-urlencoded`, not JSON or
//     multipart — parse accordingly (this template assumes form-urlencoded;
//     adjust if Spotless's working version parses it differently)
// Treat this file as a starting structure, not a tested drop-in.
//
// Required config (supabase/config.toml, in this function's section):
//   verify_jwt = false
//
// Required secrets: same PAYFAST_* + SUPABASE_* as create-payfast-payment.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import md5 from "https://esm.sh/blueimp-md5@2.19.0";

serve(async (req) => {
  try {
    const bodyText = await req.text();
    const params = new URLSearchParams(bodyText);
    const data: Record<string, string> = {};
    for (const [k, v] of params.entries()) data[k] = v;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // 1. Verify the signature PayFast sent matches what we'd compute,
    // using the same field-order/passphrase logic as create-payfast-payment.
    const receivedSignature = data.signature;
    const passphrase = Deno.env.get("PAYFAST_PASSPHRASE") ?? "";
    const paramString = Object.entries(data)
      .filter(([k]) => k !== "signature")
      .map(([k, v]) => `${k}=${encodeURIComponent(v).replace(/%20/g, "+")}`)
      .join("&")
      + (passphrase ? `&passphrase=${encodeURIComponent(passphrase).replace(/%20/g, "+")}` : "");
    const expectedSignature = md5(paramString);

    if (receivedSignature !== expectedSignature) {
      console.warn("[payfast-notify] Signature mismatch — rejecting ITN");
      return new Response("invalid signature", { status: 400 });
    }

    // 2. TODO: also validate the request came from a real PayFast server IP
    // and that payfast_data matches by re-posting back to PayFast's
    // validate endpoint. Skipped in this template — required before going live.

    const mPaymentId = data.m_payment_id;
    const pfPaymentId = data.pf_payment_id;
    const paymentStatus = data.payment_status; // "COMPLETE", "FAILED", etc.
    const amountGross = data.amount_gross;

    const { data: paymentRow, error: findErr } = await supabase
      .from("payments")
      .select("payment_id, chore_id, amount_gross")
      .eq("m_payment_id", mPaymentId)
      .single();

    if (findErr || !paymentRow) {
      console.error("[payfast-notify] No matching payment for m_payment_id:", mPaymentId);
      return new Response("payment not found", { status: 404 });
    }

    // Sanity-check the amount matches what we expected, not just trusting PayFast.
    if (Math.abs(Number(amountGross) - Number(paymentRow.amount_gross)) > 0.01) {
      console.error("[payfast-notify] Amount mismatch — flagging, not auto-completing");
      await supabase.from("payments").update({
        raw_itn: data, updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);
      return new Response("amount mismatch", { status: 400 });
    }

    if (paymentStatus === "COMPLETE") {
      await supabase.from("payments").update({
        pf_payment_id: pfPaymentId,
        status: "complete",
        raw_itn: data,
        updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);

      // Move the chore into in_progress — this is the one place outside
      // the RPC functions that's allowed to change chore status, since
      // it runs with the service role key (bypasses RLS) and is the only
      // trigger for "payment held" in the whole system.
      await supabase.from("chores").update({
        status: "in_progress",
        payment_status: "held",
      }).eq("chore_id", paymentRow.chore_id);
    } else {
      await supabase.from("payments").update({
        status: "failed",
        raw_itn: data,
        updated_at: new Date().toISOString(),
      }).eq("payment_id", paymentRow.payment_id);
    }

    return new Response("ok", { status: 200 });

  } catch (err) {
    console.error("[payfast-notify] error:", err);
    return new Response("internal error", { status: 500 });
  }
});
