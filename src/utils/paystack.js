import { supabase } from './supabaseClient';

/**
 * startPaystackPayment — kicks off a Paystack payment for an
 * offer_accepted chore.
 *
 * The transaction is initialized server-side in the
 * `create-paystack-payment` Edge Function, which owns the secret key —
 * it must never be shipped in client code or a VITE_ env var, since
 * anything prefixed VITE_ is bundled into the public JS bundle and
 * readable by anyone who opens devtools.
 *
 * Paystack's flow is a plain redirect (unlike PayFast's signed hidden
 * form) — the Edge Function returns an `authorization_url` and the
 * browser is sent straight there.
 */
export async function startPaystackPayment({ choreId, posterEmail }) {
  const { data, error } = await supabase.functions.invoke('create-paystack-payment', {
    body: { chore_id: choreId, poster_email: posterEmail },
  });

  if (error) {
    throw new Error(error.message || 'Failed to start payment.');
  }

  if (!data?.authorization_url) {
    throw new Error('Payment session response was missing the authorization URL.');
  }

  window.location.href = data.authorization_url;
}