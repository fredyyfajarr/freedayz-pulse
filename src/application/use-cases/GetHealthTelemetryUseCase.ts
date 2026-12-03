import fs from 'fs/promises';
import path from 'path';
import { IGarminClient } from '@/domain/repositories/IGarminClient';
import { IActivityRepository } from '@/domain/repositories/IActivityRepository';
import { HealthTelemetrySnapshot, GarminDailySummary, GarminHRVSummary } from '@/domain/entities/GarminHealthMetrics';
import { VO2MaxCalculator } from '@/domain/services/VO2MaxCalculator';

export class GetHealthTelemetryUseCase {
  private cacheFilePath: string;
  private isDemoCache: boolean;

  constructor(
    private garminClient: IGarminClient,
    private repository: IActivityRepository,
    userId?: string
  ) {
    const isRealUser =
      Boolean(userId) && userId !== '00000000-0000-0000-0000-000000000001';
    this.isDemoCache = !isRealUser;
    this.cacheFilePath = isRealUser
      ? path.join(process.cwd(), 'data', 'user-cache', `health-${userId}.json`)
      : path.join(process.cwd(), 'data', 'health-snapshot.json');
  }

  public async execute(forceRefresh: boolean = false): Promise<HealthTelemetrySnapshot> {
    if (!forceRefresh) {
      const cached = await this.readCache();
      if (cached) return cached;
    }

    const bestEfforts = await this.repository.getBestEfforts();
    const vo2Estimate = VO2MaxCalculator.evaluateAthleteVO2Max(bestEfforts);

    let dailySummary: GarminDailySummary | null = null;
    let dailyHistory: GarminDailySummary[] = [];
    let hrvList: GarminHRVSummary[] = [];

    if (this.garminClient.isConfigured()) {
      try {
        const now = new Date();
        const formatLocalDate = (d: Date): string => {
          const y = d.getFullYear();
          const m = String(d.getMonth() + 1).padStart(2, '0');
          const day = String(d.getDate()).padStart(2, '0');
          return `${y}-${m}-${day}`;
        };

        const todayStr = formatLocalDate(now);

        // 7 days dates array (from 6 days ago up to today)
        const dates: string[] = [];
        for (let i = 6; i >= 0; i--) {
          const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
          dates.push(formatLocalDate(d));
        }

        // 30 days ago for HRV range
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const startStr = formatLocalDate(thirtyDaysAgo);

        // Fetch 7-day daily summaries and 30-day HRV history in parallel
        const [dailySummaries, hrv] = await Promise.all([
          Promise.all(dates.map(date => this.garminClient.fetchDailySummary(date))),
          this.garminClient.fetchHRVHistory(startStr, todayStr),
        ]);

        const validDaily = dailySummaries.filter((d): d is GarminDailySummary => Boolean(d));
        dailyHistory = validDaily;

        // Find the latest day with a valid resting heart rate (> 0)
        const reversed = [...validDaily].reverse();
        const latestWithRhr = reversed.find(d => d.restingHeartRate && d.restingHeartRate > 0);
        dailySummary = latestWithRhr || (validDaily.length > 0 ? validDaily[validDaily.length - 1] : null);

        hrvList = hrv;
      } catch (err) {
        console.warn('Health telemetry fetch notice:', err);
      }
    }

    const latestHrv = hrvList.length > 0 ? hrvList[hrvList.length - 1] : null;

    const snapshot: HealthTelemetrySnapshot = {
      dailySummary,
      dailyHistory,
      latestHrv,
      hrvHistory: hrvList,
      vo2MaxEstimate: vo2Estimate,
      lastSync: new Date().toISOString(),
    };

    await this.writeCache(snapshot);
    return snapshot;
  }

  private shiftCalendarDate(dateStr: string, shiftDays: number): string {
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
    const d = new Date(parts[0], parts[1] - 1, parts[2] + shiftDays, 12, 0, 0, 0);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  private async readCache(): Promise<HealthTelemetrySnapshot | null> {
    try {
      const raw = await fs.readFile(this.cacheFilePath, 'utf8');
      const snapshot = JSON.parse(raw) as HealthTelemetrySnapshot;

      // Keep synthetic demo recovery snapshot aligned with current calendar dates
      if (this.isDemoCache && !this.garminClient.isConfigured() && snapshot.dailySummary?.calendarDate) {
        const parts = snapshot.dailySummary.calendarDate.split('-').map(Number);
        if (parts.length === 3 && !parts.some(Number.isNaN)) {
          const now = new Date();
          const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
          const snapMidnight = new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
          const shiftDays = Math.round((todayMidnight.getTime() - snapMidnight.getTime()) / 86400000);

          if (shiftDays !== 0) {
            snapshot.dailySummary = {
              ...snapshot.dailySummary,
              calendarDate: this.shiftCalendarDate(snapshot.dailySummary.calendarDate, shiftDays),
            };
            snapshot.dailyHistory = (snapshot.dailyHistory || []).map(d => ({
              ...d,
              calendarDate: this.shiftCalendarDate(d.calendarDate, shiftDays),
            }));
            if (snapshot.latestHrv) {
              snapshot.latestHrv = {
                ...snapshot.latestHrv,
                calendarDate: this.shiftCalendarDate(snapshot.latestHrv.calendarDate, shiftDays),
              };
            }
            snapshot.hrvHistory = (snapshot.hrvHistory || []).map(h => ({
              ...h,
              calendarDate: this.shiftCalendarDate(h.calendarDate, shiftDays),
            }));
          }
        }
      }

      return snapshot;
    } catch {
      return null;
    }
  }

  private async writeCache(snapshot: HealthTelemetrySnapshot): Promise<void> {
    if (this.isDemoCache) {
      // Never overwrite static demo data/health-snapshot.json during runtime
      return;
    }
    try {
      await fs.mkdir(path.dirname(this.cacheFilePath), { recursive: true });
      await fs.writeFile(this.cacheFilePath, JSON.stringify(snapshot, null, 2), 'utf8');
    } catch (err) {
      console.warn('Failed to cache health snapshot:', err);
    }
  }
}
