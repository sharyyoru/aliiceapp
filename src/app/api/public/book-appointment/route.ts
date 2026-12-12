import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { formatSwissDateWithWeekday, formatSwissTimeAmPm } from "@/lib/swissTimezone";
import { brandedEmail, infoRow, infoTable, LOGO_URL } from "@/utils/emailTemplate";
import { sendSystemEmailUnified, isEmailConfigured } from "@/lib/email";
import { resolveProviderId, checkStartTimeBookable } from "@/lib/bookingAvailability";
import { ensureAppointmentMeet } from "@/lib/googleMeet";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://placeholder.supabase.co";
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "placeholder-key";

type BookingPayload = {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  appointmentDate: string;
  service: string;
  doctorSlug: string;
  doctorName: string;
  doctorEmail: string;
  notes?: string;
  location?: string;
  language?: string;
  gender?: string;
  treatmentId?: string;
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
  // Fallback when gender is unknown or "other"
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

  // Translations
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
      clinicAddress: "Voie du Chariot 6<br>1003 Lausanne",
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
      clinicAddress: "Voie du Chariot 6<br>1003 Lausanne",
      prepareVisit: "Afin de préparer votre venue dans les meilleures conditions, nous vous invitons à confirmer votre présence et à compléter votre fiche patient avant votre rendez-vous via le lien ci-dessous.",
      confirmAndComplete: "Confirmer ma présence & compléter ma fiche patient",
      videoCall: "Visioconférence",
      joinMeet: "Rejoindre Google Meet",
    },
  };

  const texts = isFrench ? t.fr : t.en;

  // Build management URL (placeholder - will be implemented when reschedule/cancel pages exist)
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

function generateDoctorNotificationEmail(
  doctorName: string,
  patientName: string,
  patientEmail: string,
  patientPhone: string | null,
  appointmentDate: Date,
  service: string,
  notes: string | null,
  location: string | null,
  meetUrl?: string | null
): string {
  const patientRows =
    infoRow("Name", patientName) +
    infoRow("Email", patientEmail) +
    (patientPhone ? infoRow("Phone", patientPhone) : "");

  const appointmentRows =
    infoRow("Date", formatDate(appointmentDate)) +
    infoRow("Time", formatTime(appointmentDate)) +
    infoRow("Service", service) +
    (location ? infoRow("Location", location) : "") +
    (meetUrl
      ? infoRow(
          "Video Call",
          `<a href="${meetUrl}" style="color: #0ea5e9; text-decoration: underline;">${meetUrl}</a>`
        )
      : "");

  const body = `
    <p style="margin: 0 0 20px 0; font-size: 15px; color: #1a1a18;">Dear ${doctorName},</p>
    <p style="margin: 0 0 4px 0; color: #4a4742;">A new appointment has been booked through the online booking portal.</p>
    <p style="margin: 0 0 4px 0; color: #8a8578; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase;">Patient</p>
    ${infoTable(patientRows)}
    <p style="margin: 0 0 4px 0; color: #8a8578; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase;">Appointment</p>
    ${infoTable(appointmentRows)}
    ${notes ? `<p style="margin: 16px 0 4px 0; color: #8a8578; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase;">Notes</p>
    <p style="margin: 0; color: #4a4742; font-size: 14px;">${notes}</p>` : ""}
  `;

  return brandedEmail(body);
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as BookingPayload;

    const {
      firstName,
      lastName,
      email,
      phone,
      appointmentDate,
      service,
      doctorSlug,
      doctorName,
      doctorEmail,
      notes,
      location,
      language = "en",
      treatmentId,
    } = body;

    // Validate required fields
    if (!firstName || !lastName || !email || !appointmentDate || !service || !doctorSlug || !doctorName) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json(
        { error: "Invalid email format" },
        { status: 400 }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const patientName = `${firstName} ${lastName}`;
    // The booking page already sends the correct UTC ISO string via createSwissDateTime().toISOString()
    // So we just parse it directly - no need for additional timezone conversion
    const appointmentDateObj = new Date(appointmentDate);

    // Resolve the provider ID using the SAME logic as the availability endpoint
    // so the booking guard and the displayed slots never disagree.
    let providerId: string | null = await resolveProviderId(supabase, doctorName);

    // Look up treatment duration; fall back to 60 min if not found
    let durationMinutes = 60;
    if (treatmentId) {
      const { data: treatmentData } = await supabase
        .from("booking_treatments")
        .select("duration_minutes")
        .eq("id", treatmentId)
        .single();
      if (treatmentData?.duration_minutes) {
        durationMinutes = treatmentData.duration_minutes;
      }
    }

    const apptStart = appointmentDateObj;
    const apptEnd = new Date(appointmentDateObj.getTime() + durationMinutes * 60 * 1000);

    console.log(`[Booking] Checking availability for ${doctorName} (${doctorSlug}) at ${apptStart.toISOString()}`);
    console.log(`[Booking] Provider ID found: ${providerId}`);

    // Authoritative availability check — identical provider resolution, doctor
    // matching and per-30-min-slot capacity model as /api/appointments/check-availability.
    const availability = await checkStartTimeBookable(supabase, {
      doctorName,
      doctorSlug,
      startIso: apptStart.toISOString(),
      durationMinutes,
      providerId,
    });

    console.log(
      `[Booking] Availability: ok=${availability.ok} concurrent=${availability.count}/${availability.capacity} blocked=${availability.blocked}`
    );

    if (!availability.ok) {
      console.log(`[Booking] REJECTED: ${availability.count}/${availability.capacity} blocked=${availability.blocked}`);
      return NextResponse.json(
        {
          error: availability.blocked
            ? "This time slot is unavailable. Please choose another time."
            : `This time slot is fully booked (${availability.count}/${availability.capacity}). Please choose another time.`,
        },
        { status: 409 }
      );
    }

    console.log(`[Booking] ALLOWED: ${availability.count} < ${availability.capacity}`);

    // ── Machine availability check ──
    // Look up if the treatment requires a machine:
    // 1. Direct machine_id on booking_treatments (preferred)
    // 2. Fallback: linked_service_id → service_machines
    let resolvedMachineId: string | null = null;
    if (treatmentId) {
      const { data: treatmentRow } = await supabase
        .from("booking_treatments")
        .select("machine_id, linked_service_id")
        .eq("id", treatmentId)
        .single();

      if (treatmentRow?.machine_id) {
        // Direct assignment on booking treatment
        resolvedMachineId = treatmentRow.machine_id;
        const { data: machine } = await supabase
          .from("machines")
          .select("max_concurrent, name")
          .eq("id", resolvedMachineId)
          .single();

        if (machine) {
          const { data: machineAppts } = await supabase
            .from("appointments")
            .select("id, appointment_group_id")
            .contains("machine_ids", [resolvedMachineId])
            .lt("start_time", apptEnd.toISOString())
            .gt("end_time", apptStart.toISOString())
            .not("status", "in", "(cancelled,no_show)");

          if (machineAppts) {
            const uniqueUses = new Set(machineAppts.map((a) => a.appointment_group_id || a.id));
            if (uniqueUses.size >= machine.max_concurrent) {
              console.log(`[Booking] REJECTED: Machine ${machine.name} at capacity (${uniqueUses.size}/${machine.max_concurrent})`);
              return NextResponse.json(
                { error: `The ${machine.name} is not available at this time. Please choose another slot.` },
                { status: 409 }
              );
            }
          }
        }
      } else if (treatmentRow?.linked_service_id) {
        const { data: machineMapping } = await supabase
          .from("service_machines")
          .select("machine_id, machines(max_concurrent, name)")
          .eq("service_id", treatmentRow.linked_service_id)
          .limit(1)
          .single();

        if (machineMapping) {
          resolvedMachineId = machineMapping.machine_id;
          const machine = machineMapping.machines as any;
          const maxConcurrent = machine?.max_concurrent ?? 1;

          // Count overlapping appointments using this machine (dedup by group)
          const { data: machineAppts } = await supabase
            .from("appointments")
            .select("id, appointment_group_id")
            .contains("machine_ids", [resolvedMachineId])
            .lt("start_time", apptEnd.toISOString())
            .gt("end_time", apptStart.toISOString())
            .not("status", "in", "(cancelled,no_show)");

          if (machineAppts) {
            const uniqueUses = new Set(machineAppts.map((a) => a.appointment_group_id || a.id));
            if (uniqueUses.size >= maxConcurrent) {
              console.log(`[Booking] REJECTED: Machine ${machine?.name} at capacity (${uniqueUses.size}/${maxConcurrent})`);
              return NextResponse.json(
                { error: `The ${machine?.name || "required machine"} is not available at this time. Please choose another slot.` },
                { status: 409 }
              );
            }
          }
        }
      }
    }

    // Check if patient exists or create new — use ilike + limit(1) to handle
    // case-insensitive matching and gracefully tolerate any pre-existing duplicates.
    let patientId: string;
    let patientGender: string | undefined;
    const { data: existingPatients } = await supabase
      .from("patients")
      .select("id, gender")
      .ilike("email", email)
      .limit(1);

    const existingPatient = existingPatients?.[0] ?? null;

    let isNewPatient = false;
    if (existingPatient) {
      patientId = existingPatient.id;
      patientGender = existingPatient.gender ?? undefined;
      console.log(`[Booking] Found existing patient: ${patientId}`);
    } else {
      // Create new patient
      const { data: newPatient, error: patientError } = await supabase
        .from("patients")
        .insert({
          first_name: firstName,
          last_name: lastName,
          email: email.toLowerCase(),
          phone: phone || null,
          source: "online_booking",
        })
        .select("id")
        .single();

      if (patientError || !newPatient) {
        console.error("Error creating patient:", patientError);
        return NextResponse.json(
          { error: "Failed to create patient record" },
          { status: 500 }
        );
      }

      patientId = newPatient.id;
      isNewPatient = true;
    }

    // providerId was already looked up earlier for availability check
    // If it wasn't found earlier, try one more lookup method
    if (!providerId) {
      const simpleName = doctorName.replace(/^Dr\.\s*/i, "");
      const { data: providerBySimpleName } = await supabase
        .from("providers")
        .select("id")
        .ilike("name", `%${simpleName.split(" ")[0]}%`)
        .single();
      
      if (providerBySimpleName) {
        providerId = providerBySimpleName.id;
        console.log("Found provider by simple name:", providerBySimpleName.id);
      } else {
        console.log("Provider not found for doctor:", doctorName, "- appointment will not be linked to a specific provider");
      }
    } else {
      console.log("Using provider:", providerId, "for doctor:", doctorName);
    }

    // Build reason field - include [Doctor: Name], [Online Booking], and [Lang: xx] for downstream use
    const reason = `${service}${notes ? ` - ${notes}` : ""} [Doctor: ${doctorName.replace("Dr. ", "")}] [Online Booking] [Lang: ${language}]`;

    // Create the appointment
    const { data: appointment, error: appointmentError } = await supabase
      .from("appointments")
      .insert({
        patient_id: patientId,
        provider_id: providerId,
        start_time: appointmentDateObj.toISOString(),
        end_time: apptEnd.toISOString(),
        reason,
        location: location || "Geneva",
        status: "scheduled",
        source: "online_booking",
        machine_ids: resolvedMachineId ? [resolvedMachineId] : [],
      })
      .select("id")
      .single();

    if (appointmentError || !appointment) {
      console.error("Error creating appointment:", appointmentError);
      return NextResponse.json(
        { error: "Failed to create appointment" },
        { status: 500 }
      );
    }

    // Create an OPEN Google Meet space for this appointment (best-effort)
    const meetSpace = await ensureAppointmentMeet(appointment.id);
    const meetUrl = meetSpace?.meetUrl ?? null;

    // If this is a new patient, trigger the patient-created workflow to create deal and task
    if (isNewPatient) {
      try {
        // Get the base URL from the request
        const url = new URL(request.url);
        const baseUrl = `${url.protocol}//${url.host}`;
        
        await fetch(`${baseUrl}/api/workflows/patient-created`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patient_id: patientId }),
        });
        console.log("✓ Triggered patient-created workflow for new patient:", patientId);
      } catch (err) {
        console.error("✗ Failed to trigger patient-created workflow:", err);
        // Don't fail the booking if workflow trigger fails
      }
    }

    // Send confirmation email to patient
    console.log("Attempting to send confirmation emails...");
    console.log("Email service configured:", isEmailConfigured());
    console.log("Patient email:", email);
    console.log("Doctor email:", doctorEmail);
    
    const emailSubject = language === "fr"
      ? `Votre rendez-vous au sein de Maison Tóā`
      : `Your appointment at Maison Tóā`;

    // Auto-create patient information form and get the URL
    let formUrl: string | undefined;
    const isFrench = language === "fr";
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

    try {
      const patientEmailHtml = generatePatientConfirmationEmail(
        lastName,
        patientGender,
        doctorName,
        appointmentDateObj,
        service,
        location || null,
        language,
        appointment.id,
        formUrl,
        meetUrl
      );
      await sendEmail(email, emailSubject, patientEmailHtml);
      console.log("✓ Patient confirmation email sent successfully to:", email);
    } catch (err) {
      console.error("✗ Error sending patient email:", err);
    }

    // Send notification email to doctor
    try {
      const doctorEmailHtml = generateDoctorNotificationEmail(
        doctorName,
        patientName,
        email,
        phone || null,
        appointmentDateObj,
        service,
        notes || null,
        location || null,
        meetUrl
      );
      await sendEmail(
        doctorEmail,
        `New Appointment: ${patientName} - ${formatDate(appointmentDateObj)}`,
        doctorEmailHtml
      );
      console.log("✓ Doctor notification email sent successfully to:", doctorEmail);
    } catch (err) {
      console.error("✗ Error sending doctor email:", err);
    }

    return NextResponse.json({
      ok: true,
      appointmentId: appointment.id,
      meetUrl,
      meetSpaceName: meetSpace?.meetSpaceName ?? null,
      message: "Appointment booked successfully",
    });
  } catch (error) {
    console.error("Error booking appointment:", error);
    return NextResponse.json(
      { error: "Failed to book appointment", details: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 }
    );
  }
}
