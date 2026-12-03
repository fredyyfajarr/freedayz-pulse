import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import type { User } from '@supabase/supabase-js';
import { createClient } from '@/utils/supabase/server';

export type ApiAuthResult =
  | { user: User; response?: never }
  | { user?: never; response: NextResponse };

/**
 * Verifies that an incoming API route request has a valid authenticated Supabase session
 * or an active Demo Mode session (pulse_demo_mode=1).
 * Returns { user } on success, or { response } with HTTP 401 Unauthorized on failure.
 */
export async function requireAuthenticatedUser(): Promise<ApiAuthResult> {
  try {
    const cookieStore = await cookies();
    const demoCookie = cookieStore.get('pulse_demo_mode')?.value;

    if (demoCookie === 'coach') {
      const demoCoach: User = {
        id: '00000000-0000-0000-0000-000000000002',
        email: 'silvani.putri@freedayzz.pulse',
        app_metadata: {},
        user_metadata: {
          full_name: 'Silvani Putri',
          role: 'coach',
          running_club: 'Freedayzz Athletic Club',
          garmin_demo_mode: true,
        },
        aud: 'authenticated',
        created_at: new Date().toISOString(),
      };
      return { user: demoCoach };
    }

    if (demoCookie === '1') {
      const demoUser: User = {
        id: '00000000-0000-0000-0000-000000000001',
        email: 'muhammad.aziz@freedayzz.pulse',
        app_metadata: {},
        user_metadata: {
          full_name: 'Muhammad Aziz Mufashal',
          role: 'athlete',
          garmin_demo_mode: true,
          garmin_connected: true,
        },
        aud: 'authenticated',
        created_at: new Date().toISOString(),
      };
      return { user: demoUser };
    }

    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return {
        response: NextResponse.json(
          { error: 'Unauthorized. Silakan login terlebih dahulu.' },
          { status: 401 }
        ),
      };
    }

    return { user };
  } catch {
    return {
      response: NextResponse.json(
        { error: 'Unauthorized. Gagal memverifikasi sesi.' },
        { status: 401 }
      ),
    };
  }
}
