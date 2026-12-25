import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { settingsProblem, supabaseAnonKey, supabaseUrl } from "@/lib/env";

/**
 * Refreshes the Supabase session cookie for admin routes and turns away
 * signed-out visitors early. The real permission check is requireAdmin().
 * Also explains a deployment whose settings are missing, which would otherwise be a bare error 500.
 */
export async function proxy(request: NextRequest) {
  const problem = settingsProblem();
  if (problem) {
    console.error("Settings problem.", problem);
    return new NextResponse(
      `Site Pulse is not set up yet.\n\n${problem}\n\nIn Vercel, open Settings > Environment Variables, correct this, then redeploy.`,
      { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } },
    );
  }
  if (!request.nextUrl.pathname.startsWith("/admin")) return NextResponse.next();

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && request.nextUrl.pathname !== "/admin/login") {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }
  return response;
}

export const config = { matcher: ["/admin/:path*", "/worker/:path*"] };
