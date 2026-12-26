/** What Dexcom's API v3 returns for alerts, logged events and devices, as its documentation describes it. */

export type AlertName =
  | "unknown" | "high" | "low" | "rise" | "fall" | "outOfRange" | "urgentLow" | "urgentLowSoon" | "noReadings" | "fixedLow";

export interface AlertRecord {
  recordId: string;
  systemTime: string;
  displayTime: string;
  alertName: AlertName;
  alertState: "unknown" | "inactive" | "activeSnoozed" | "activeAlarming";
  displayDevice: string;
  displayApp?: string | null;
  transmitterGeneration: string;
}

export interface EventRecord {
  recordId: string;
  systemTime: string;
  displayTime: string;
  eventStatus: "created" | "updated" | "deleted";
  eventType: "unknown" | "insulin" | "carbs" | "exercise" | "health" | "bloodGlucose" | "notes";
  eventSubType:
    | "unknown" | "None" | "fastActing" | "longActing" | "light" | "medium" | "heavy"
    | "illness" | "stress" | "highSymptoms" | "lowSymptoms" | "cycle" | "alcohol" | null;
  /** A number for everything but notes, sent as text. */
  value: string;
  unit: string | null;
}

export interface AlertSetting {
  alertName: AlertName;
  value: number | null;
  unit: string | null;
  /** Minutes before it sounds again after being acknowledged. */
  snooze: number | null;
  enabled: boolean;
  /** How long the reading has to stay past the limit before the first alert. */
  delay?: number | null;
  /** For rise and fall: the reading that also has to be passed. */
  secondaryTriggerCondition?: number | null;
}

export interface AlertSchedule {
  alertScheduleSettings: {
    alertScheduleName: string;
    isEnabled: boolean;
    isDefaultSchedule: boolean;
    startTime: string;
    endTime: string;
    daysOfWeek: string[];
    isActive?: boolean | null;
  };
  alertSettings: AlertSetting[];
}

export interface DeviceRecord {
  lastUploadDate: string;
  transmitterGeneration: string;
  transmitterGenerationVariant?: string;
  displayDevice: string;
  displayApp: string | null;
  alertSchedules: AlertSchedule[];
}

export interface RecordList<T> {
  recordType: string;
  recordVersion: string;
  userId: string;
  records: T[];
}
