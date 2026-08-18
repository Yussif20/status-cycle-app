import { redirect } from 'next/navigation';

/**
 * There is one page worth landing on, so `/` sends you there and the guard in
 * `proxy.ts` decides what happens next. Signed out, that is two hops to
 * /login — which is the price of keeping the session check in exactly one
 * place rather than duplicating it here.
 */
export default function HomePage() {
  redirect('/dashboard');
}
