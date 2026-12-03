'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';

function mapAuthErrorMessage(
  error: { message?: string; code?: string; status?: number; name?: string },
  isId: boolean
): string {
  const msg = (error.message || '').toLowerCase();
  const code = (error.code || '').toLowerCase();
  const name = (error.name || '').toLowerCase();

  // 1. Network / DNS / Unreachable Supabase Project
  if (
    msg.includes('fetch failed') ||
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    msg.includes('network') ||
    name.includes('retryablefetcherror') ||
    error.status === 0
  ) {
    return isId
      ? 'Gagal terhubung ke server autentikasi Supabase (koneksi terputus atau project Supabase sedang nonaktif/paused). Periksa koneksi/konfigurasi Supabase, atau gunakan tombol "1-Klik Demo" di bawah.'
      : 'Unable to reach Supabase authentication server (network error or Supabase project is paused/deleted). Please verify your Supabase URL/connection or use "1-Click Demo" below.';
  }

  // 2. Unconfirmed email
  if (msg.includes('email not confirmed') || code === 'email_not_confirmed') {
    return isId
      ? 'Email belum dikonfirmasi. Silakan klik tautan konfirmasi di kotak masuk email Anda terlebih dahulu.'
      : 'Email not confirmed. Please click the confirmation link in your email inbox before signing in.';
  }

  // 3. Invalid username/email or password
  if (
    code === 'invalid_credentials' ||
    msg.includes('invalid login credentials') ||
    msg.includes('invalid email or password') ||
    msg.includes('invalid credentials')
  ) {
    return isId
      ? 'Email atau kata sandi salah. Silakan periksa kembali kredensial Anda.'
      : 'Incorrect email or password. Please check your credentials and try again.';
  }

  // 4. Duplicate account on signup
  if (
    code === 'user_already_exists' ||
    msg.includes('user already registered') ||
    msg.includes('already been registered')
  ) {
    return isId
      ? 'Email ini sudah terdaftar. Silakan masuk (Sign In) dengan akun Anda.'
      : 'This email is already registered. Please sign in instead.';
  }

  // 5. Rate limit
  if (msg.includes('rate limit') || error.status === 429) {
    return isId
      ? 'Terlalu banyak percobaan. Silakan tunggu beberapa saat sebelum mencoba lagi.'
      : 'Too many attempts. Please wait a moment before trying again.';
  }

  return error.message || (isId ? 'Terjadi kesalahan autentikasi.' : 'Authentication error occurred.');
}

export async function login(formData: FormData) {
  const supabase = await createClient();

  const email = (formData.get('email') as string)?.trim();
  const password = formData.get('password') as string;
  const next = (formData.get('next') as string) || '';
  const isId = (formData.get('locale') as string)?.toUpperCase() !== 'EN';

  if (!email || !password) {
    return { error: isId ? 'Email dan kata sandi wajib diisi.' : 'Email and password are required.' };
  }

  let data: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>['data'] | null = null;
  let error: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>['error'] | null = null;

  try {
    const res = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    data = res.data;
    error = res.error;
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string; status?: number; name?: string };
    return { error: mapAuthErrorMessage(e, isId) };
  }

  if (error) {
    return { error: mapAuthErrorMessage(error, isId) };
  }

  // Check user role & connection status
  let targetUrl = '/dashboard';

  if (data?.user) {
    const meta = data.user.user_metadata;
    const userRole = meta?.role || 'athlete';

    // Coaches manage athletes and NEVER need an athlete Garmin API key or onboarding
    if (userRole === 'coach') {
      targetUrl = '/dashboard';
    } else {
      const hasMetaConnection =
        meta?.garmin_connected === true ||
        meta?.onboarding_completed === true ||
        meta?.garmin_demo_mode === true ||
        !!meta?.garmin_api_key;

      if (!hasMetaConnection) {
        try {
          const { data: connection } = await supabase
            .from('user_garmin_connections')
            .select('id, is_active, garmin_api_key')
            .eq('user_id', data.user.id)
            .maybeSingle();

          if (!connection || (!connection.garmin_api_key && !connection.is_active)) {
            // Only prompt for onboarding if completely new athlete without any connection record
            targetUrl = '/onboarding';
          }
        } catch {
          // If table doesn't exist or query fails, let the user into dashboard smoothly
          targetUrl = '/dashboard';
        }
      }
    }
  }

  // Only honor `next` when user is not required to complete onboarding first
  if (
    targetUrl !== '/onboarding' &&
    next &&
    next.startsWith('/') &&
    !next.startsWith('//') &&
    next !== '/login' &&
    next !== '/onboarding'
  ) {
    targetUrl = next;
  }

  revalidatePath('/', 'layout');
  redirect(targetUrl);
}

export async function signup(formData: FormData) {
  const supabase = await createClient();

  const email = (formData.get('email') as string)?.trim();
  const password = formData.get('password') as string;
  const fullName = (formData.get('fullName') as string)?.trim() || email.split('@')[0];
  const rawRole = (formData.get('role') as string) || 'athlete';
  const role: 'athlete' | 'coach' = rawRole === 'coach' ? 'coach' : 'athlete';
  const isId = (formData.get('locale') as string)?.toUpperCase() !== 'EN';

  if (!email || !password) {
    return { error: isId ? 'Email dan kata sandi wajib diisi.' : 'Email and password are required.' };
  }

  if (password.length < 6) {
    return { error: isId ? 'Kata sandi minimal 6 karakter.' : 'Password must be at least 6 characters.' };
  }

  let data: Awaited<ReturnType<typeof supabase.auth.signUp>>['data'] | null = null;
  let error: Awaited<ReturnType<typeof supabase.auth.signUp>>['error'] | null = null;

  try {
    const res = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          role: role,
        },
      },
    });
    data = res.data;
    error = res.error;
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string; status?: number; name?: string };
    return { error: mapAuthErrorMessage(e, isId) };
  }

  if (error) {
    return { error: mapAuthErrorMessage(error, isId) };
  }

  // If email confirmation is required in Supabase, data.session is null and data.user is created
  const needsEmailConfirmation = !data?.session;

  return {
    success: true,
    email: email,
    needsEmailConfirmation,
    message: needsEmailConfirmation
      ? (isId
          ? `Tautan konfirmasi telah dikirim ke ${email}. Silakan buka email Anda untuk mengaktifkan akun.`
          : `A confirmation link has been sent to ${email}. Please check your email to activate your account.`)
      : (isId
          ? 'Registrasi akun berhasil! Silakan masukkan kata sandi untuk masuk.'
          : 'Account registered successfully! Please enter your password to sign in.'),
  };
}

export async function resendConfirmation(formData: FormData) {
  const supabase = await createClient();
  const email = (formData.get('email') as string)?.trim();
  const isId = (formData.get('locale') as string)?.toUpperCase() !== 'EN';

  if (!email) {
    return { error: isId ? 'Alamat email wajib diisi.' : 'Email address is required.' };
  }

  try {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
    });

    if (error) {
      return { error: mapAuthErrorMessage(error, isId) };
    }
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string; status?: number; name?: string };
    return { error: mapAuthErrorMessage(e, isId) };
  }

  return {
    success: true,
    message: isId
      ? `Tautan verifikasi baru berhasil dikirim ke ${email}. Periksa kotak masuk dan folder spam.`
      : `A new verification link has been sent to ${email}. Check your inbox and spam folder.`,
  };
}

export async function saveGarminConnection(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    const cookieStore = await cookies();
    if (cookieStore.get('pulse_demo_mode')?.value === '1') {
      return {
        error:
          'Mode Demo 1-Klik bersifat statis. Masuk dengan akun terdaftar untuk menghubungkan API Key Garmin pribadi Anda.',
      };
    }
    return { error: 'Sesi kedaluwarsa, silakan masuk kembali.' };
  }

  const garminApiKey = (formData.get('garminApiKey') as string)?.trim() || '';
  const hrZoneMethod = (formData.get('hrZoneMethod') as string) || 'HRR';
  const parsedWeeklyTarget = parseFloat((formData.get('weeklyTargetKm') as string) || '30');
  const weeklyTargetKm = Number.isFinite(parsedWeeklyTarget) && parsedWeeklyTarget > 0 ? parsedWeeklyTarget : 30;
  const hasRealKey = garminApiKey.length > 0;

  // 1. Always save in Supabase Auth user_metadata (guaranteed to persist with user identity)
  await supabase.auth.updateUser({
    data: {
      garmin_api_key: garminApiKey,
      garmin_connected: hasRealKey,
      garmin_demo_mode: !hasRealKey,
      onboarding_completed: true,
      hr_zone_method: hrZoneMethod,
      weekly_target_km: weeklyTargetKm,
      garmin_connected_at: hasRealKey ? new Date().toISOString() : null,
    },
  });

  // 2. Also save to user_garmin_connections and athlete_biometrics tables
  try {
    await supabase.from('user_garmin_connections').upsert({
      user_id: user.id,
      garmin_api_key: garminApiKey,
      is_active: hasRealKey,
      sync_status: hasRealKey ? 'CONFIGURED' : 'DEMO_MODE',
      last_synced_at: new Date().toISOString(),
    }, { onConflict: 'user_id' });

    await supabase.from('athlete_biometrics').upsert({
      user_id: user.id,
      hr_zone_method: hrZoneMethod,
      auto_sync_rhr: true,
      weekly_target_km: weeklyTargetKm,
    }, { onConflict: 'user_id' });
  } catch (err: any) {
    console.warn('Optional table upsert notice:', err);
  }

  revalidatePath('/', 'layout');
  redirect('/dashboard');
}

export async function updateAthleteBiodata(formData: FormData) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    const cookieStore = await cookies();
    if (cookieStore.get('pulse_demo_mode')?.value === '1') {
      return {
        error:
          'Mode Demo 1-Klik bersifat statis (read-only). Masuk dengan akun terdaftar untuk menyimpan biodata permanen.',
      };
    }
    return { error: 'Sesi kedaluwarsa, silakan masuk kembali.' };
  }

  const fullName = (formData.get('fullName') as string)?.trim() || '';
  const gender = (formData.get('gender') as string) || 'male';
  const birthDate = (formData.get('birthDate') as string) || '';
  const weightKg = parseFloat((formData.get('weightKg') as string) || '0');
  const heightCm = parseFloat((formData.get('heightCm') as string) || '0');
  const runningClub = (formData.get('runningClub') as string)?.trim() || '';
  const weeklyTargetKm = parseFloat((formData.get('weeklyTargetKm') as string) || '30');

  // 1. Update user metadata in Supabase Auth (always persists with user session)
  const { error: metaError } = await supabase.auth.updateUser({
    data: {
      full_name: fullName,
      gender,
      birth_date: birthDate,
      weight_kg: weightKg,
      height_cm: heightCm,
      running_club: runningClub,
      weekly_target_km: weeklyTargetKm,
      biodata_updated_at: new Date().toISOString(),
    },
  });

  if (metaError) {
    return { error: metaError.message };
  }

  // 2. Update profiles table
  try {
    await supabase
      .from('profiles')
      .update({
        full_name: fullName,
        updated_at: new Date().toISOString(),
      })
      .eq('id', user.id);
  } catch (err) {
    console.warn('Optional profile update notice:', err);
  }

  // 3. Update athlete_biometrics table
  try {
    await supabase
      .from('athlete_biometrics')
      .upsert(
        {
          user_id: user.id,
          weekly_target_km: weeklyTargetKm,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
  } catch (err) {
    console.warn('Optional biometrics update notice:', err);
  }

  revalidatePath('/settings');
  revalidatePath('/dashboard');
  return { success: true, message: 'Biodata atlet berhasil disimpan!' };
}

export async function signout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const cookieStore = await cookies();
  cookieStore.delete('pulse_demo_mode');
  revalidatePath('/', 'layout');
  redirect('/login');
}

export async function exitDemoMode() {
  const cookieStore = await cookies();
  cookieStore.delete('pulse_demo_mode');
  revalidatePath('/', 'layout');
  redirect('/login');
}
