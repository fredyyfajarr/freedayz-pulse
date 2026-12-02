import fs from 'fs/promises';
import path from 'path';
import { Activity } from '@/domain/entities/Activity';
import { ActivityDetail } from '@/domain/entities/ActivityDetail';
import { BestEffort } from '@/domain/entities/BestEffort';
import { IActivityRepository } from '@/domain/repositories/IActivityRepository';
import { GarminMappers } from '@/infrastructure/garmin/GarminMappers';

export class LocalFileActivityRepository implements IActivityRepository {
  private dataDir: string;
  private activitiesFile: string;
  private detailsDir: string;
  private prsFile: string;
  private syncFile: string;

  constructor(customDataDir?: string) {
    this.dataDir = customDataDir || path.join(process.cwd(), 'data');
    this.activitiesFile = path.join(this.dataDir, 'activities.json');
    this.detailsDir = path.join(this.dataDir, 'details');
    this.prsFile = path.join(this.dataDir, 'best-efforts.json');
    this.syncFile = path.join(this.dataDir, 'sync-state.json');
  }

  private async ensureDirs(): Promise<void> {
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
      await fs.mkdir(this.detailsDir, { recursive: true });
    } catch (err) {
      // Safe fallback on read-only environments like Vercel serverless
    }
  }

  private isSyntheticId(id: unknown): boolean {
    return typeof id === 'string' && id.startsWith('9000000');
  }

  private getSyntheticDayShiftDays(newestSyntheticDate: Date, now: Date): number {
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const newestMidnight = new Date(
      newestSyntheticDate.getFullYear(),
      newestSyntheticDate.getMonth(),
      newestSyntheticDate.getDate(),
      0,
      0,
      0,
      0
    );
    return Math.round((todayMidnight.getTime() - newestMidnight.getTime()) / 86400000);
  }

  private formatLocalDateTimeStr(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
  }

  private async getSyntheticShiftDaysFromActivities(): Promise<number> {
    try {
      const data = await fs.readFile(this.activitiesFile, 'utf-8');
      const list: Array<{ id?: string; startTime?: string }> = JSON.parse(data);
      const newestSynthetic = list.find(item => this.isSyntheticId(item.id) && item.startTime);
      if (!newestSynthetic?.startTime) return 0;
      return this.getSyntheticDayShiftDays(new Date(newestSynthetic.startTime), new Date());
    } catch {
      return 0;
    }
  }

  public async getAllActivities(): Promise<Activity[]> {
    await this.ensureDirs();
    try {
      const data = await fs.readFile(this.activitiesFile, 'utf-8');
      const list: Record<string, unknown>[] = JSON.parse(data);
      const now = new Date();
      const newestSynthetic = list.find(item => this.isSyntheticId(item.id) && typeof item.startTime === 'string');
      const dayShiftDays = newestSynthetic
        ? this.getSyntheticDayShiftDays(new Date(newestSynthetic.startTime as string), now)
        : 0;
      const dayShiftMs = dayShiftDays * 86400000;

      return list.map(item => {
        const rawStart = new Date(item.startTime as string);
        if (this.isSyntheticId(item.id) && dayShiftDays !== 0) {
          let shiftedMs = rawStart.getTime() + dayShiftMs;
          if (shiftedMs > now.getTime()) {
            const todayMidnightMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
            shiftedMs = Math.max(todayMidnightMs + 60000, now.getTime() - 60000);
          }
          const shiftedDate = new Date(shiftedMs);
          return {
            ...(item as unknown as Activity),
            startTime: shiftedDate,
            startTimeLocalStr: this.formatLocalDateTimeStr(shiftedDate),
          };
        }
        return {
          ...(item as unknown as Activity),
          startTime: rawStart,
        };
      });
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'ENOENT') return [];
      console.error('Error reading activities cache:', err);
      return [];
    }
  }

  public async getActivityById(id: string): Promise<Activity | null> {
    const list = await this.getAllActivities();
    return list.find(a => a.id === id) || null;
  }

  public async getActivityDetail(id: string): Promise<ActivityDetail | null> {
    await this.ensureDirs();
    const filePath = path.join(this.detailsDir, `${id}.json`);
    try {
      const data = await fs.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(data);
      if (!parsed.metricStream && parsed.activityDetailMetrics) {
        const mapped = GarminMappers.mapRawDetail(id, parsed);
        await fs.writeFile(filePath, JSON.stringify(mapped, null, 2), 'utf-8');
        return mapped;
      }
      return parsed;
    } catch (err: any) {
      if (err.code === 'ENOENT') return null;
      console.error(`Error reading activity detail for ${id}:`, err);
      return null;
    }
  }

  public async saveActivities(newActivities: Activity[]): Promise<void> {
    await this.ensureDirs();
    const existing = await this.getAllActivities();
    const map = new Map<string, Activity>();

    for (const a of existing) {
      map.set(a.id, a);
    }
    for (const a of newActivities) {
      map.set(a.id, a);
    }

    const merged = Array.from(map.values()).sort(
      (a, b) => b.startTime.getTime() - a.startTime.getTime()
    );

    try {
      await fs.writeFile(this.activitiesFile, JSON.stringify(merged, null, 2), 'utf-8');
    } catch (err) {
      console.warn('Failed to write activities.json (likely read-only runtime):', err);
    }
  }

  public async saveActivityDetail(detail: ActivityDetail): Promise<void> {
    await this.ensureDirs();
    try {
      const filePath = path.join(this.detailsDir, `${detail.activityId}.json`);
      await fs.writeFile(filePath, JSON.stringify(detail, null, 2), 'utf-8');
    } catch (err) {
      console.warn(`Failed to write activity detail ${detail.activityId}:`, err);
    }
  }

  public async getBestEfforts(): Promise<BestEffort[]> {
    await this.ensureDirs();
    try {
      const data = await fs.readFile(this.prsFile, 'utf-8');
      const list: Record<string, unknown>[] = JSON.parse(data);
      const dayShiftDays = await this.getSyntheticShiftDaysFromActivities();
      const dayShiftMs = dayShiftDays * 86400000;

      return list.map(item => {
        const rawDate = new Date(item.dateAchieved as string);
        const adjustedDate =
          this.isSyntheticId(item.activityId) && dayShiftDays !== 0
            ? new Date(rawDate.getTime() + dayShiftMs)
            : rawDate;
        return {
          ...(item as unknown as BestEffort),
          dateAchieved: adjustedDate,
        };
      });
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'ENOENT') return [];
      return [];
    }
  }

  public async saveBestEfforts(efforts: BestEffort[]): Promise<void> {
    await this.ensureDirs();
    try {
      await fs.writeFile(this.prsFile, JSON.stringify(efforts, null, 2), 'utf-8');
    } catch (err) {
      console.warn('Failed to write best-efforts.json:', err);
    }
  }

  public async getLastSyncTimestamp(): Promise<Date | null> {
    await this.ensureDirs();
    try {
      const data = await fs.readFile(this.syncFile, 'utf-8');
      const parsed = JSON.parse(data);
      return parsed.lastSync ? new Date(parsed.lastSync) : null;
    } catch {
      return null;
    }
  }

  public async setLastSyncTimestamp(date: Date): Promise<void> {
    await this.ensureDirs();
    try {
      await fs.writeFile(
        this.syncFile,
        JSON.stringify({ lastSync: date.toISOString() }, null, 2),
        'utf-8'
      );
    } catch (err) {
      console.warn('Failed to write sync-state.json:', err);
    }
  }
}
