import { NextRequest, NextResponse } from 'next/server';
import { container } from '@/infrastructure/di/container';
import { requireAuthenticatedUser } from '@/utils/supabase/apiAuth';
import { GarminApiClient } from '@/infrastructure/garmin/GarminApiClient';
import { GetActivityDetailUseCase } from '@/application/use-cases/GetActivityDetailUseCase';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedUser();
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const isDemo = auth.user.user_metadata?.garmin_demo_mode === true;
    const userApiKey =
      typeof auth.user.user_metadata?.garmin_api_key === 'string' &&
      auth.user.user_metadata.garmin_api_key.trim().length > 0
        ? auth.user.user_metadata.garmin_api_key.trim()
        : undefined;

    const detailUseCase = !isDemo && userApiKey
      ? new GetActivityDetailUseCase(
          container.repository,
          new GarminApiClient(undefined, userApiKey)
        )
      : container.activityDetailUseCase;

    const result = await detailUseCase.execute(id);
    return NextResponse.json(result);
  } catch (err: any) {
    console.error(`Error in /api/activities/[id]:`, err);
    return NextResponse.json(
      { error: err.message || 'Failed to fetch activity details' },
      { status: 404 }
    );
  }
}
