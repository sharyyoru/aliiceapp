import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { formatSwissDateWithWeekday, formatSwissTimeAmPm } from "@/lib/swissTimezone";
import { brandedEmail, infoRow, infoTable, LOGO_URL } from "@/utils/emailTemplate";
import { sendSystemEmailUnified, isEmailConfigured } from "@/lib/email";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "placeholder-key";

const fromEmail = process.env.EMAIL_FROM_ADDRESS || "info@mail.maisontoa.com";

type SendConfirmationPayload = {
  appointmentId: string;
  patientEmail: string;
  patientFirstName: string;
  patientLastName: string;
  patientGender?: string;
  doctorName: string;
  appointmentDate: string;
  service: string;
  location?: string;
  language?: string;
  meetUrl?: string | null;
};

async function sendEmail(to: string, subject: string, html: string) {
  if (!isEmailConfigured()) {
    console.log("Email service not configured, skipping email send");
    return;
  }

  const result = await sendSystemEmailUnified({
    to,
    subject,
    html,
  });

  if (!result.success) {
    console.error("Error sending email:", result.error);
    throw new Error(`Failed to send email: ${result.error}`);
  }
}

function formatDate(date: Date, language = "en"): string {
  if (language === "fr") {
    return date.toLocaleDateString("fr-FR", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "Europe/Zurich",
    });
  }
  return formatSwissDateWithWeekday(date);
}

function formatTime(date: Date, language = "en"): string {
  if (language === "fr") {
    return date.toLocaleTimeString("fr-FR", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Europe/Zurich",
    });
  }
  return formatSwissTimeAmPm(date);
}

function getSalutation(
  lastName: string,
  gender: string | undefined,
  language: string
): string {
  const isFrench = language === "fr";

  if (gender === "female") {
    return isFrench ? `Chère Madame ${lastName}` : `Dear Ms. ${lastName}`;
  } else if (gender === "male") {
    return isFrench ? `Cher Monsieur ${lastName}` : `Dear Mr. ${lastName}`;
  }
  return isFrench ? "Madame, Monsieur," : "Dear Sir or Madam,";
}

function generatePatientConfirmationEmail(
  lastName: string,
  gender: string | undefined,
  doctorName: string,
  appointmentDate: Date,
  service: string,
  location: string | null,
  language: string,
  appointmentId?: string,
  formUrl?: string,
  meetUrl?: string | null
): string {
  const isFrench = language === "fr";
  const salutation = getSalutation(lastName, gender, language);

  const t = {
    en: {
      subject: "Your appointment at Maison Tóā",
      confirmed: "We are pleased to confirm your appointment at Maison Tóā.",
      yourAppointment: "Your appointment",
      date: "Date",
      time: "Time",
      treatment: "Treatment",
      practitioner: "Practitioner",
      manageAppointment: "You may manage your appointment at any time.",
      reschedule: "Reschedule my appointment",
      cancel: "Cancel my appointment",
      closing: "We look forward to welcoming you.",
      prepareVisit: "To prepare your visit in the best conditions, please confirm your attendance and complete your patient information form prior to your appointment via the link below.",
      confirmAndComplete: "Confirm my appointment & complete my file",
      videoCall: "Video call",
      joinMeet: "Join Google Meet",
    },
    fr: {
      subject: "Votre rendez-vous au sein de Maison Tóā",
      confirmed: "Nous avons le plaisir de vous confirmer votre rendez-vous au sein de Maison Tóā.",
      yourAppointment: "Votre rendez-vous",
      date: "Date",
      time: "Heure",
      treatment: "Soin",
      practitioner: "Praticien",
      manageAppointment: "Vous avez la possibilité de gérer votre rendez-vous à tout moment.",
      reschedule: "Modifier mon rendez-vous",
      cancel: "Annuler mon rendez-vous",
      closing: "Dans l'attente du plaisir de vous accueillir, nous vous prions d'agréer nos salutations distinguées.",
      prepareVisit: "Afin de préparer votre venue dans les meilleures conditions, nous vous invitons à confirmer votre présence et à compléter votre fiche patient avant votre rendez-vous via le lien ci-dessous.",
      confirmAndComplete: "Confirmer ma présence & compléter ma fiche patient",
      videoCall: "Visioconférence",
      joinMeet: "Rejoindre Google Meet",
    },
  };

  const texts = isFrench ? t.fr : t.en;

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://maison-toa-dk99.vercel.app";
  const manageUrl = appointmentId
    ? `${appUrl}/appointments/manage?id=${appointmentId}`
    : `${appUrl}/book-appointment`;

  const rows =
    infoRow(texts.practitioner, doctorName) +
    infoRow(texts.date, formatDate(appointmentDate, language)) +
    infoRow(texts.time, formatTime(appointmentDate, language)) +
    infoRow(texts.treatment, service) +
    (location ? infoRow(isFrench ? "Lieu" : "Location", location) : "") +
    (meetUrl
      ? infoRow(
          texts.videoCall,
          `<a href="${meetUrl}" style="color: #0ea5e9; text-decoration: underline;">${meetUrl}</a>`
        )
      : "");

  const body = `
    <p style="margin: 0 0 20px 0; font-size: 15px; color: #1a1a18;">${salutation}</p>
    <p style="margin: 0 0 20px 0; color: #4a4742;">${texts.confirmed}</p>
    <p style="margin: 0 0 8px 0; color: #8a8578; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase;">${texts.yourAppointment}</p>
    ${infoTable(rows)}
    ${meetUrl ? `
    <table cellpadding="0" cellspacing="0" border="0" style="width: 100%; margin: 0 0 24px 0;">
      <tr>
        <td>
          <a href="${meetUrl}" style="display: block; background-color: #0284c7; color: #ffffff; text-decoration: none; padding: 14px 24px; border-radius: 8px; text-align: center; font-size: 14px; font-weight: 600;">${texts.joinMeet}</a>
        </td>
      </tr>
    </table>
    ` : ''}
    ${formUrl ? `
    <p style="margin: 24px 0 16px 0; color: #4a4742;">${texts.prepareVisit}</p>
    <table cellpadding="0" cellspacing="0" border="0" style="width: 100%; margin: 0 0 24px 0;">
      <tr>
        <td>
          <a href="${formUrl}" style="display: block; background-color: #0ea5e9; color: #ffffff; text-decoration: none; padding: 14px 24px; border-radius: 8px; text-align: center; font-size: 14px; font-weight: 600;">${texts.confirmAndComplete}</a>
        </td>
      </tr>
    </table>
    ` : ''}
    <p style="margin: 16px 0; color: #4a4742;">${texts.manageAppointment}</p>
    <table cellpadding="0" cellspacing="0" border="0" style="width: 100%; margin: 24px 0;">
      <tr>
        <td style="padding: 0 8px 8px 0;">
          <a href="${manageUrl}&action=reschedule" style="display: block; background-color: #1a1a18; color: #ffffff; text-decoration: none; padding: 14px 24px; border-radius: 8px; text-align: center; font-size: 14px; font-weight: 500;">${texts.reschedule}</a>
        </td>
      </tr>
      <tr>
        <td style="padding: 0 8px 0 0;">
          <a href="${manageUrl}&action=cancel" style="display: block; background-color: #f5f3ef; color: #1a1a18; text-decoration: none; padding: 14px 24px; border-radius: 8px; text-align: center; font-size: 14px; font-weight: 500; border: 1px solid #e8e3db;">${texts.cancel}</a>
        </td>
      </tr>
    </table>
    <p style="margin: 24px 0 0 0; color: #4a4742;">${texts.closing}</p>
    <p style="margin: 8px 0 0 0; color: #1a1a18; font-weight: 500;">Maison Tóā</p>
    <img src="${LOGO_URL}" alt="Maison Tóā" width="80" style="display: block; width: 80px; height: auto; margin: 16px 0 0 0;">
  `;

  return brandedEmail(body);
}

function sanitizeMeetUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" || parsed.hostname !== "meet.google.com") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as SendConfirmationPayload;

    const {
      appointmentId,
      patientEmail,
      patientFirstName,
      patientLastName,
      patientGender,
      doctorName,
      appointmentDate,
      service,
      location,
      language = "en",
      meetUrl,
    } = body;

    if (!patientEmail || !appointmentDate) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    const appointmentDateObj = new Date(appointmentDate);
    const isFrench = language === "fr";

    const emailSubject = isFrench
      ? `Votre rendez-vous au sein de Maison Tóā`
      : `Your appointment at Maison Tóā`;

    // Initialize Supabase client
    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    
    // Get patient ID and Meet URL from appointment if we have it
    let patientId: string | null = null;
    let resolvedMeetUrl: string | null = sanitizeMeetUrl(meetUrl);
    if (appointmentId) {
      const { data: appointment, error: apptErr } = await supabase
        .from("appointments")
        .select("patient_id, meet_url, meet_link")
        .eq("id", appointmentId)
        .single();

      if (!apptErr && appointment) {
        patientId = appointment.patient_id;
        resolvedMeetUrl =
          sanitizeMeetUrl(appointment.meet_url || appointment.meet_link) ?? resolvedMeetUrl;
      } else if (apptErr) {
        const { data: legacyAppt } = await supabase
          .from("appointments")
          .select("patient_id, meet_link")
          .eq("id", appointmentId)
          .single();
        if (legacyAppt) {
          patientId = legacyAppt.patient_id;
          resolvedMeetUrl = sanitizeMeetUrl(legacyAppt.meet_link) ?? resolvedMeetUrl;
        }
      }
    }

    // Auto-create patient information form and get the URL
    let formUrl: string | undefined;
    if (patientId) {
      try {
        const formId = isFrench ? "patient-information-fr" : "patient-information-en";
        const formName = isFrench ? "Informations patient" : "Patient Information Form";
        
        // Create form submission record
        const { data: formSubmission, error: formError } = await supabase
          .from("patient_form_submissions")
          .insert({
            patient_id: patientId,
            form_id: formId,
            form_name: formName,
            status: "pending",
            submission_data: {},
          })
          .select("id, token")
          .single();
        
        if (!formError && formSubmission) {
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://maison-toa-dk99.vercel.app";
          formUrl = `${appUrl}/form/${formId}?token=${formSubmission.token}`;
          console.log("✓ Patient form created with URL:", formUrl);
        }
      } catch (formErr) {
        console.error("Error creating patient form:", formErr);
        // Continue without form - non-critical
      }
    }

    const patientEmailHtml = generatePatientConfirmationEmail(
      patientLastName || patientFirstName || "Patient",
      patientGender,
      doctorName || "your practitioner",
      appointmentDateObj,
      service || "Consultation",
      location || null,
      language,
      appointmentId,
      formUrl,
      resolvedMeetUrl
    );

    await sendEmail(patientEmail, emailSubject, patientEmailHtml);
    console.log("✓ Branded confirmation email sent to:", patientEmail);

    // Store email record in database
    await supabase.from("emails").insert({
      patient_id: patientId,
      to_address: patientEmail,
      from_address: fromEmail,
      subject: emailSubject,
      body: patientEmailHtml,
      direction: "outbound",
      status: "sent",
      sent_at: new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      message: "Confirmation email sent successfully",
    });
  } catch (error) {
    console.error("Error sending confirmation email:", error);
    return NextResponse.json(
      { error: "Failed to send confirmation email", details: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
