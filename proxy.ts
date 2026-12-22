import {NextResponse} from 'next/server';
import {timingSafeEqual} from 'node:crypto';
import type {NextRequest} from 'next/server';

export function proxy(request: NextRequest) {
  const staging = process.env.SADROSVET_ENV === 'staging';
  if (staging) {
    const password = process.env.STAGING_HTTP_PASSWORD || '';
    const auth = request.headers.get('authorization') || '';
    const expected = Buffer.from('Basic ' + Buffer.from('staging:' + password).toString('base64'));
    const supplied = Buffer.from(auth);
    if (password.length < 20 || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return new NextResponse('Testovaci prostredi – prihlaseni je nutne.', {status:401,headers:{
        'WWW-Authenticate':'Basic realm="Sadrosvet staging"',
        'Cache-Control':'private, no-store',
        'X-Robots-Tag':'noindex, nofollow'
      }});
    }
  }
  if (process.env.DATABASE_MAINTENANCE === 'true' && request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.json({error:'Probíhá krátká údržba e-shopu. Zkuste to prosím za několik minut.'},
      {status:503,headers:{'Retry-After':'120','Cache-Control':'no-store'}});
  }
  const response = NextResponse.next();
  if (staging) {
    response.headers.set('X-Robots-Tag','noindex, nofollow');
    response.headers.set('Cache-Control','private, no-store');
  }
  return response;
}
export const config = {matcher:['/((?!_next/static|_next/image|favicon.ico).*)']};
