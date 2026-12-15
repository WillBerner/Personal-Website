import { Component, OnInit, AfterViewInit, OnDestroy, NgZone, ElementRef, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import emailjs from '@emailjs/browser';

import descriptions from '../content.json';

// Google reCAPTCHA v2 ("I'm not a robot" checkbox).
// 1. Create a v2 Checkbox key pair at https://www.google.com/recaptcha/admin
//    (add willberner.com and localhost as domains).
// 2. Paste the SITE key below (it's public, safe to commit).
// 3. Paste the SECRET key into your EmailJS dashboard so EmailJS verifies the token
//    server-side (see README notes in the chat). Never put the secret key in this repo.
const RECAPTCHA_SITE_KEY = '6Let50cuAAAAAGIjYxNL1OBgaLmoLyVxV_UqwTUa';
const RECAPTCHA_SCRIPT_URL = 'https://www.google.com/recaptcha/api.js?render=explicit';

// Bots typically submit instantly; real people need a few seconds to fill in 4 fields.
const MIN_FILL_TIME_MS = 4000;

declare const grecaptcha: {
  ready?: (cb: () => void) => void;
  render: (el: HTMLElement, params: Record<string, unknown>) => number;
  reset: (id?: number) => void;
};

@Component({
    selector: 'app-websites',
    templateUrl: './websites.component.html',
    styleUrl: './websites.component.scss',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [CommonModule, ReactiveFormsModule]
})
export class WebsitesComponent implements OnInit, AfterViewInit, OnDestroy {

  @ViewChild('captchaContainer') captchaContainer?: ElementRef<HTMLElement>;

  public websites = descriptions.websites;
  public contactForm!: FormGroup;
  public isSubmitting = false;
  public submissionMessage = '';
  public submissionError = false;

  public captchaToken: string | null = null;
  public captchaLoadFailed = false;

  private captchaWidgetId: number | null = null;
  private formShownAt = 0;

  constructor(private fb: FormBuilder, private zone: NgZone) {}

  ngOnInit(): void {
    emailjs.init('mhYYK-GTia4KMXKPZ');
    this.formShownAt = Date.now();

    this.contactForm = this.fb.group({
      name: ['', [Validators.required, Validators.minLength(2)]],
      email: ['', [Validators.required, Validators.email]],
      subject: ['', [Validators.required, Validators.minLength(3)]],
      message: ['', [Validators.required, Validators.minLength(10)]],
      // Honeypot: real users never see or fill this in
      website: ['']
    });
  }

  ngAfterViewInit(): void {
    this.loadRecaptchaScript().then(
      () => {
        try {
          this.renderCaptcha();
        } catch (err) {
          // e.g. invalid/mismatched site key
          console.error('reCAPTCHA render failed:', err);
          this.zone.run(() => (this.captchaLoadFailed = true));
        }
      },
      (err) => {
        console.error('reCAPTCHA load failed:', err);
        this.zone.run(() => (this.captchaLoadFailed = true));
      }
    );
  }

  ngOnDestroy(): void {
    this.captchaWidgetId = null;
  }

  private loadRecaptchaScript(): Promise<void> {
    return new Promise((resolve, reject) => {
      // With render=explicit, api.js defines a stub `grecaptcha` (only `ready`) right away;
      // `render` / `reset` appear a moment later. So "defined" is NOT the same as "ready".
      if (this.isGrecaptchaReady()) {
        resolve();
        return;
      }

      // Script may already be on the page from a previous visit to this route
      let script = document.querySelector<HTMLScriptElement>(`script[src="${RECAPTCHA_SCRIPT_URL}"]`);
      if (!script) {
        script = document.createElement('script');
        script.src = RECAPTCHA_SCRIPT_URL;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }

      script.addEventListener('error', () => reject(new Error('reCAPTCHA script failed to load')));
      this.waitForGrecaptcha(resolve, reject);
    });
  }

  private isGrecaptchaReady(): boolean {
    return typeof grecaptcha !== 'undefined' && typeof grecaptcha.render === 'function';
  }

  // Poll until the real widget API (render/reset) is available, up to ~10s
  private waitForGrecaptcha(resolve: () => void, reject: (e: Error) => void, attempts = 0): void {
    if (this.isGrecaptchaReady()) {
      resolve();
    } else if (attempts > 100) {
      reject(new Error('reCAPTCHA API not ready'));
    } else {
      setTimeout(() => this.waitForGrecaptcha(resolve, reject, attempts + 1), 100);
    }
  }

  private renderCaptcha(): void {
    const el = this.captchaContainer?.nativeElement;
    if (!el || this.captchaWidgetId !== null) {
      return;
    }

    this.captchaWidgetId = grecaptcha.render(el, {
      sitekey: RECAPTCHA_SITE_KEY,
      // Google invokes these outside Angular's zone, so re-enter it to update the view
      callback: (token: string) => this.zone.run(() => (this.captchaToken = token)),
      'expired-callback': () => this.zone.run(() => (this.captchaToken = null)),
      'error-callback': () => this.zone.run(() => (this.captchaToken = null))
    });
  }

  private resetCaptcha(): void {
    this.captchaToken = null;
    if (this.captchaWidgetId !== null) {
      grecaptcha.reset(this.captchaWidgetId);
    }
  }

  onSubmit(): void {
    if (this.contactForm.invalid) {
      return;
    }

    const formData = this.contactForm.value;

    // Honeypot filled in, or form submitted implausibly fast: almost certainly a bot.
    // Pretend success so the bot gets no signal, but send nothing.
    if (formData.website || Date.now() - this.formShownAt < MIN_FILL_TIME_MS) {
      this.showSuccess();
      return;
    }

    // Human verification must be completed before anything is sent
    if (!this.captchaToken) {
      this.submissionError = true;
      this.submissionMessage = 'Please complete the "I\'m not a robot" check before sending.';
      return;
    }

    this.isSubmitting = true;
    this.submissionMessage = '';

    // Send email using EmailJS. EmailJS verifies 'g-recaptcha-response' with Google
    // server-side (when enabled in the EmailJS dashboard) and rejects the request if invalid.
    emailjs.send(
      'service_od18hs7',
      'template_5s2cwxq',
      {
        to_email: 'will.o.berner@gmail.com',
        from_name: formData.name,
        from_email: formData.email,
        subject: formData.subject,
        message: formData.message,
        'g-recaptcha-response': this.captchaToken
      }
    ).then(
      () => {
        this.showSuccess();
        this.resetCaptcha(); // tokens are single-use
      },
      () => {
        this.submissionError = true;
        this.submissionMessage = 'Sorry, there was an error sending your message. Please try again or contact me directly at will.o.berner@gmail.com.';
        this.isSubmitting = false;
        this.resetCaptcha();
      }
    );
  }

  private showSuccess(): void {
    this.submissionError = false;
    this.submissionMessage = 'Thank you! Your inquiry has been sent. I\'ll get back to you soon.';
    this.contactForm.reset({ website: '' });
    this.formShownAt = Date.now();
    this.isSubmitting = false;

    // Clear message after 6 seconds
    setTimeout(() => {
      this.submissionMessage = '';
    }, 6000);
  }

}
