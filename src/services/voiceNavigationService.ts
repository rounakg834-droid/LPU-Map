/**
 * Voice Navigation Service for LPU Smart Campus Navigator
 * Provides hands-free Google Maps-style spoken turn-by-turn audio guidance
 * via the standard HTML5 Web SpeechSynthesis API.
 */

import { TurnInstruction } from '../types/navigation';

export class VoiceNavigationService {
  private isMuted = false;
  private isPaused = false;
  private lastSpokenText: string | null = null;
  private lastSpokenTime = 0;
  private lastSpokenInstructionId: string | null = null;
  private lastSpokenThreshold: number | null = null;
  private lastAnnouncedActiveStepId: string | null = null;
  private lastUpcomingTurnId: string | null = null;
  private lastUpcomingThreshold: number | null = null;
  private lastArrivedKey: string | null = null;

  constructor() {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        this.isMuted = localStorage.getItem('lpu_nav_voice_muted') === 'true';
      } catch {
        this.isMuted = false;
      }
    }
  }

  public isVoiceSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    try {
      localStorage.setItem('lpu_nav_voice_muted', muted ? 'true' : 'false');
    } catch {
      // Ignore quota errors
    }
    if (muted) {
      this.stop();
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.isMuted);
    return this.isMuted;
  }

  public setPaused(paused: boolean): void {
    this.isPaused = paused;
    if (paused) {
      this.stop();
    }
  }

  public stop(): void {
    if (this.isVoiceSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }

  public speak(text: string, priority = false): void {
    if (this.isMuted || this.isPaused || !this.isVoiceSupported()) return;

    const now = Date.now();
    // Prevent duplicate speech within 4 seconds unless priority
    if (!priority && this.lastSpokenText === text && now - this.lastSpokenTime < 4000) {
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = 1.0;
      utterance.pitch = 1.0;

      this.lastSpokenText = text;
      this.lastSpokenTime = now;
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn('[VoiceNavigation] Speech synthesis error:', e);
    }
  }

  /**
   * Spoken turn announcement triggered at smart distance thresholds
   */
  public announceTurn(instruction: TurnInstruction, distanceToTurnMeters: number): void {
    if (this.isMuted || this.isPaused || !instruction) return;

    // Thresholds:
    // Immediate: <= 15m ("Turn right onto...")
    // Close: 16m - 40m ("In 30 meters, turn right...")
    // Advance: 41m - 80m ("In 70 meters, turn right...")
    let threshold: number | null = null;
    let spokenText = '';

    if (instruction.maneuver === 'arrive' || distanceToTurnMeters <= 15) {
      threshold = 15;
      if (instruction.maneuver === 'arrive') {
        spokenText = instruction.instruction;
      } else {
        spokenText = `${instruction.instruction} now`;
      }
    } else if (distanceToTurnMeters <= 45) {
      threshold = 45;
      spokenText = `In ${Math.round(distanceToTurnMeters)} meters, ${instruction.instruction.toLowerCase()}`;
    } else if (distanceToTurnMeters <= 90) {
      threshold = 90;
      spokenText = `In ${Math.round(distanceToTurnMeters)} meters, ${instruction.instruction.toLowerCase()}`;
    }

    if (!threshold) return;

    // Avoid repeating the exact instruction at the same threshold
    if (
      this.lastSpokenInstructionId === instruction.id &&
      this.lastSpokenThreshold === threshold &&
      Date.now() - this.lastSpokenTime < 10000
    ) {
      return;
    }

    this.lastSpokenInstructionId = instruction.id;
    this.lastSpokenThreshold = threshold;
    this.speak(spokenText, threshold <= 15);
  }

  public resetNavigationState(): void {
    this.lastSpokenText = null;
    this.lastSpokenTime = 0;
    this.lastSpokenInstructionId = null;
    this.lastSpokenThreshold = null;
    this.lastAnnouncedActiveStepId = null;
    this.lastUpcomingTurnId = null;
    this.lastUpcomingThreshold = null;
    this.lastArrivedKey = null;
    this.stop();
  }

  /**
   * Synchronize spoken voice prompts directly with the active displayed maneuver
   * and upcoming turn countdown threshold.
   */
  public announceActiveStep(
    activeInstruction: TurnInstruction,
    nextInstruction?: TurnInstruction | null,
    distanceToNextTurnMeters?: number
  ): void {
    if (this.isMuted || this.isPaused || !activeInstruction) return;

    // 1. Announce newly activated displayed instruction immediately on step transition
    if (this.lastAnnouncedActiveStepId !== activeInstruction.id) {
      this.lastAnnouncedActiveStepId = activeInstruction.id;
      this.lastUpcomingTurnId = null;
      this.lastUpcomingThreshold = null;

      const text =
        activeInstruction.maneuver === 'arrive'
          ? activeInstruction.instruction
          : activeInstruction.instruction;
      this.speak(text, true);
      return;
    }

    // 2. Announce upcoming turn distance warning while traveling along the active leg
    if (
      nextInstruction &&
      typeof distanceToNextTurnMeters === 'number' &&
      Number.isFinite(distanceToNextTurnMeters)
    ) {
      let threshold: number | null = null;
      let spokenText = '';

      if (distanceToNextTurnMeters <= 15) {
        threshold = 15;
        spokenText = nextInstruction.maneuver === 'arrive'
          ? nextInstruction.instruction
          : `${nextInstruction.instruction} now`;
      } else if (distanceToNextTurnMeters <= 45) {
        threshold = 45;
        const lower = nextInstruction.instruction.charAt(0).toLowerCase() + nextInstruction.instruction.slice(1);
        spokenText = `In ${Math.max(15, Math.round(distanceToNextTurnMeters))} meters, ${lower}`;
      }

      if (!threshold) return;

      if (
        this.lastUpcomingTurnId === nextInstruction.id &&
        this.lastUpcomingThreshold === threshold
      ) {
        return;
      }

      this.lastUpcomingTurnId = nextInstruction.id;
      this.lastUpcomingThreshold = threshold;
      this.speak(spokenText, threshold <= 15);
    }
  }

  public announceRerouting(): void {
    this.lastSpokenInstructionId = null;
    this.lastSpokenThreshold = null;
    this.lastAnnouncedActiveStepId = null;
    this.lastUpcomingTurnId = null;
    this.lastUpcomingThreshold = null;
    this.speak('Rerouting. Calculating new path...', true);
  }

  public announceArrival(destinationName: string): void {
    if (this.lastArrivedKey === destinationName) return;
    this.lastArrivedKey = destinationName;
    this.speak(`You have arrived at ${destinationName}!`, true);
  }

  public announceDeparture(firstInstruction?: TurnInstruction): void {
    this.resetNavigationState();
    if (firstInstruction) {
      this.lastAnnouncedActiveStepId = firstInstruction.id;
      this.speak(`Starting navigation. ${firstInstruction.instruction}`, true);
    } else {
      this.speak('Starting navigation.', true);
    }
  }
}

export const voiceNavigationService = new VoiceNavigationService();
