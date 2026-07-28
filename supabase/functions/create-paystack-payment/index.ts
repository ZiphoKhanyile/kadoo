// supabase/functions/create-paystack-payment/index.ts
//
// Starts a Paystack transaction for an offer_accepted chore. Called by
// src/utils/paystack.js (supabase.functions.invoke).
//
// Required secrets (set via `supabase secrets set` — NEVER put the
// secret key in frontend code or a VITE_ env var, since anything
// prefixed VITE_ is bundled into the public JS bundle and readable by
// anyone):
//   PAYSTACK_SECRET_KEY   (starts with sk_test_... in test mode, sk_live_... in live mode)
//   SITE_URL              (your deployed frontend origin, for the callback URL)
//   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (usually auto-injected)

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const PAYSTACK_SECRET_KEY = Deno.env.get("PAYSTACK_SECRET_KEY")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { chore_id, poster_email } = await req.json();

    if (!chore_id) {
      return new Response(JSON.stringify({ error: "chore_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: chore, error: choreErr } = await supabase
      .from("chores")
      .select("chore_id, agreed_amount, status, poster:poster_id ( email )")
      .eq("chore_id", chore_id)
      .single();

    if (choreErr || !chore) {
      return new Response(JSON.stringify({ error: "Chore not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (chore.status !== "offer_accepted") {
      return new Response(JSON.stringify({ error: `Chore is not awaiting payment (status: ${chore.status})` }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const realAmount = Number(chore.agreed_amount);
    const email = poster_email || chore.poster?.email;
    if (!email) {
      return new Response(JSON.stringify({ error: "No email on file for this poster" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const reference = `${chore_id}-${Date.now()}`;
    const siteUrl = Deno.env.get("SITE_URL") ?? "http://localhost:5173";

    const { error: insertErr } = await supabase.from("payments").insert({
      chore_id,
      m_payment_id: reference,
      amount_gross: realAmount,
      status: "pending",
      payout_status: "not_due",
      gateway: "paystack",
    });
    if (insertErr) {
      return new Response(JSON.stringify({ error: insertErr.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const amountInCents = Math.round(realAmount * 100);

    const paystackRes = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${PAYSTACK_SECRET_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        amount: amountInCents,
        currency: "ZAR",
        reference,
        callback_url: `${siteUrl}/chore/${chore_id}?payment=success`,
        metadata: { chore_id },
      }),
    });

    const paystackData = await paystackRes.json();

    if (!paystackRes.ok || !paystackData.status) {
      console.error("[create-paystack-payment] Paystack error:", paystackData);
      await supabase.from("payments").update({ status: "failed" }).eq("m_payment_id", reference);
      return new Response(JSON.stringify({ error: paystackData.message || "Failed to start payment" }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      authorization_url: paystackData.data.authorization_url,
      reference,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });

  } catch (err) {
    console.error("[create-paystack-payment] error:", err);
    return new Response(JSON.stringify({ error: "Internal error creating payment session" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});