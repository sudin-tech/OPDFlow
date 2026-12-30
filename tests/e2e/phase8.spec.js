import { expect, test } from '@playwright/test';
import { loadE2eFixtures } from './helpers.js';

let fixtures;

const PDF_BYTES = Buffer.from(
  [
    '%PDF-1.4',
    '1 0 obj',
    '<< /Type /Catalog /Pages 2 0 R >>',
    'endobj',
    '2 0 obj',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    'endobj',
    '3 0 obj',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    'endobj',
    '4 0 obj',
    '<< /Length 44 >>',
    'stream',
    'BT /F1 18 Tf 20 100 Td (E2E Lab Report) Tj ET',
    'endstream',
    'endobj',
    '5 0 obj',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    'endobj',
    'trailer',
    '<< /Root 1 0 R >>',
    '%%EOF',
  ].join('\n'),
  'utf8',
);

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z0YQAAAAASUVORK5CYII=',
  'base64',
);

test.beforeAll(async () => {
  fixtures = await loadE2eFixtures();
});

async function signIn(page, email, password, nextPath = '/app') {
  await page.goto(`/login?next=${encodeURIComponent(nextPath)}`);
  await page.getByLabel(/^Email address \(required\)$/).fill(email);
  await page.getByLabel(/^Password \(required\)$/).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`${nextPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
}

async function newSignedInContext(browser, email, password, nextPath = '/app') {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, password, nextPath);
  return { context, page };
}

async function selectOptionByText(select, text) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  expect(value, `option matching "${text}"`).toBeTruthy();
  await select.selectOption(value);
}

async function uploadFileViaDialog(dialog, { title, kind, file }) {
  if (kind) {
    await dialog.locator('#document-upload-kind').selectOption(kind);
  }
  if (title) {
    await dialog.locator('#document-upload-title').fill(title);
  }
  await dialog.locator('input[type="file"]').setInputFiles(file);
  await dialog.getByRole('button', { name: 'Upload document' }).click();
}

test('doctor orders labs, lab tech processes and uploads a report, doctor manages documents, public share resolves and revokes, receptionist is restricted', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const patient = fixtures.labPatient;

  // Doctor creates a lab order from the lab workspace.
  const doctor = await newSignedInContext(browser, fixtures.labDoctor.email, fixtures.password);
  let shareUrl;
  try {
    const { page } = doctor;
    await page.getByRole('link', { name: 'Lab', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/lab$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Lab' })).toBeVisible();

    await page.getByRole('button', { name: 'New lab order' }).click();
    const createDialog = page.getByRole('dialog', { name: 'New lab order' });
    await expect(createDialog).toBeVisible();
    await selectOptionByText(createDialog.locator('#lab-order-patient'), patient.fullName);
    await createDialog.locator('#lab-order-priority').selectOption('HIGH');
    await createDialog.locator('#lab-order-notes').fill('Check pre-operative hemoglobin');
    await createDialog.getByRole('checkbox', { name: /Complete Blood Count/ }).check();
    await createDialog.getByRole('button', { name: 'Create lab order' }).click();

    await expect(page.getByText('Lab order created', { exact: true })).toBeVisible();
    const detailDialog = page.getByRole('dialog', { name: 'Lab order details' });
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByText(patient.fullName, { exact: false }).first()).toBeVisible();
    await expect(detailDialog.getByText('Ordered', { exact: true }).first()).toBeVisible();
    await expect(detailDialog.getByText('High priority', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('Complete Blood Count', { exact: true })).toBeVisible();
    await detailDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(detailDialog).toHaveCount(0);

    const orderArticle = page.locator('article').filter({ hasText: patient.fullName }).first();
    await expect(orderArticle).toBeVisible();
    await expect(orderArticle).toContainText('High priority');
  } finally {
    await doctor.context.close();
  }

  // Lab technician maintains the catalog, advances the order, uploads the
  // report, records the result, and marks the order result ready.
  const labTech = await newSignedInContext(browser, fixtures.labTech.email, fixtures.password, '/app/lab');
  try {
    const { page } = labTech;
    await expect(page.getByRole('heading', { level: 1, name: 'Lab' })).toBeVisible();

    await page.getByRole('tab', { name: 'Catalog' }).click();
    await page.getByRole('button', { name: 'New lab test' }).click();
    const testDialog = page.getByRole('dialog', { name: 'New lab test' });
    await expect(testDialog).toBeVisible();
    await testDialog.locator('#lab-test-name').fill('Thyroid Panel');
    await testDialog.locator('#lab-test-code').fill('THYROID');
    await testDialog.getByRole('button', { name: 'Add lab test' }).click();
    await expect(page.getByText('Lab test added', { exact: true })).toBeVisible();
    await expect(testDialog).toHaveCount(0);
    await expect(page.getByRole('listitem').filter({ hasText: 'Thyroid Panel' }).first()).toBeVisible();

    await page.getByRole('tab', { name: 'Orders' }).click();
    const orderArticle = page.locator('article').filter({ hasText: patient.fullName }).first();
    await expect(orderArticle).toBeVisible();
    await orderArticle.getByRole('button', { name: `Open lab order for ${patient.fullName}` }).click();

    const detailDialog = page.getByRole('dialog', { name: 'Lab order details' });
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByText('Complete Blood Count', { exact: true })).toBeVisible();

    await detailDialog.getByRole('button', { name: 'Mark sample collected' }).click();
    await expect(page.getByText('Status is now Sample collected.', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('Sample collected', { exact: true }).first()).toBeVisible();

    await detailDialog.getByRole('button', { name: 'Start processing' }).click();
    await expect(page.getByText('Status is now Processing.', { exact: true })).toBeVisible();

    const resultForm = detailDialog.getByRole('form', { name: 'Result for Complete Blood Count' });
    await expect(resultForm).toBeVisible();

    await resultForm.getByRole('button', { name: 'Upload report' }).click();
    const uploadDialog = page.getByRole('dialog', { name: 'Upload document' });
    await expect(uploadDialog).toBeVisible();
    await expect(uploadDialog.locator('#document-upload-kind')).toHaveValue('LAB_REPORT');
    await uploadFileViaDialog(uploadDialog, {
      title: 'CBC Lab Report',
      file: { name: 'cbc-report.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
    });
    await expect(page.getByText('Document uploaded', { exact: true })).toBeVisible();
    await expect(uploadDialog).toHaveCount(0);

    await expect(resultForm.locator('select')).toContainText('CBC Lab Report');
    await selectOptionByText(resultForm.locator('select'), 'CBC Lab Report');
    await resultForm.getByLabel(/^Value/).fill('13.6');
    await resultForm.getByLabel(/^Unit/).fill('g/dL');
    await resultForm.getByLabel(/^Summary/).fill('Within normal limits.');
    await resultForm.getByRole('button', { name: 'Save result' }).click();
    await expect(page.getByText('Lab result saved', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('13.6 g/dL', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('Completed', { exact: true }).first()).toBeVisible();

    await detailDialog.getByRole('button', { name: 'Mark result ready' }).click();
    await expect(page.getByText('Status is now Result ready.', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('Result ready', { exact: true }).first()).toBeVisible();
    await detailDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(detailDialog).toHaveCount(0);
  } finally {
    await labTech.context.close();
  }

  // Doctor reads the result and manages documents on the patient record.
  const doctorDocs = await newSignedInContext(
    browser,
    fixtures.labDoctor.email,
    fixtures.password,
    `/app/patients/${patient.id}`,
  );
  try {
    const { page } = doctorDocs;
    await expect(page.getByRole('heading', { level: 1, name: patient.fullName })).toBeVisible();
    const documentsPanel = page.locator('section[aria-labelledby="patient-documents-heading"]');
    await expect(documentsPanel.getByRole('heading', { name: 'Patient documents' })).toBeVisible();
    await expect(documentsPanel.getByRole('listitem').filter({ hasText: 'CBC Lab Report' }).first()).toBeVisible();

    // Lab result is visible on the lab workspace order.
    await page.getByRole('link', { name: 'Lab', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/lab$/);
    const orderArticle = page.locator('article').filter({ hasText: patient.fullName }).first();
    await expect(orderArticle).toBeVisible();
    await expect(orderArticle).toContainText('Result ready');
    await orderArticle.getByRole('button', { name: `Open lab order for ${patient.fullName}` }).click();
    const detailDialog = page.getByRole('dialog', { name: 'Lab order details' });
    await expect(detailDialog).toBeVisible();
    await expect(detailDialog.getByText('13.6 g/dL', { exact: true })).toBeVisible();
    await expect(detailDialog.getByText('Within normal limits.', { exact: false })).toBeVisible();
    await detailDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(detailDialog).toHaveCount(0);

    await page.goto(`/app/patients/${patient.id}`);
    await expect(documentsPanel.getByRole('heading', { name: 'Patient documents' })).toBeVisible();

    // Upload a PDF referral.
    await documentsPanel.getByRole('button', { name: 'Upload document' }).click();
    const uploadDialog = page.getByRole('dialog', { name: 'Upload document' });
    await expect(uploadDialog).toBeVisible();
    await uploadFileViaDialog(uploadDialog, {
      title: 'Referral Letter',
      kind: 'REFERRAL',
      file: { name: 'referral.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
    });
    await expect(page.getByText('Document uploaded', { exact: true })).toBeVisible();
    await expect(uploadDialog).toHaveCount(0);
    const referralRow = documentsPanel.getByRole('listitem').filter({ hasText: 'Referral Letter' }).first();
    await expect(referralRow).toBeVisible();
    await expect(referralRow).toContainText('Ready');

    // Preview the PDF in an iframe backed by a blob URL.
    await referralRow.getByRole('button', { name: 'View Referral Letter' }).click();
    const viewerDialog = page.getByRole('dialog', { name: 'Referral Letter' });
    await expect(viewerDialog).toBeVisible();
    const previewFrame = viewerDialog.getByTitle('Preview of Referral Letter');
    await expect(previewFrame).toBeVisible();
    await expect(previewFrame).toHaveAttribute('src', /^blob:/);
    await viewerDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(viewerDialog).toHaveCount(0);

    // Download the ready document.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      referralRow.getByRole('button', { name: 'Download Referral Letter' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('Referral Letter.pdf');

    // Create a public share link.
    await referralRow.getByRole('button', { name: 'Share Referral Letter' }).click();
    const shareDialog = page.getByRole('dialog', { name: 'Share document' });
    await expect(shareDialog).toBeVisible();
    await shareDialog.getByRole('button', { name: 'Create share link' }).click();
    await expect(shareDialog.getByText('Share link ready', { exact: true })).toBeVisible();
    shareUrl = await shareDialog.getByLabel('Share link').inputValue();
    expect(shareUrl).toContain('/share#');
    await shareDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(shareDialog).toHaveCount(0);

    // Public visitor resolves and downloads the shared document.
    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    try {
      await publicPage.goto(shareUrl);
      await expect(publicPage.getByRole('heading', { level: 1, name: 'Referral Letter' })).toBeVisible();
      await expect(publicPage.getByText('Shared by E2E Lab Clinic', { exact: true })).toBeVisible();
      const [shareDownload] = await Promise.all([
        publicPage.waitForEvent('download'),
        publicPage.getByRole('button', { name: 'Download document' }).click(),
      ]);
      expect(shareDownload.suggestedFilename()).toBe('Referral Letter.pdf');
    } finally {
      await publicContext.close();
    }

    // Doctor revokes the link; it stops resolving.
    await referralRow.getByRole('button', { name: 'Share Referral Letter' }).click();
    const shareDialogAgain = page.getByRole('dialog', { name: 'Share document' });
    await expect(shareDialogAgain).toBeVisible();
    const shareRow = shareDialogAgain.getByRole('listitem').filter({ hasText: 'Active' }).first();
    await expect(shareRow).toBeVisible();
    await shareRow.getByRole('button', { name: 'Revoke' }).click();
    await expect(page.getByText('Share link revoked', { exact: true })).toBeVisible();
    await expect(shareDialogAgain.getByText('Revoked', { exact: true }).first()).toBeVisible();
    await shareDialogAgain.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(shareDialogAgain).toHaveCount(0);

    const revokedContext = await browser.newContext();
    const revokedPage = await revokedContext.newPage();
    try {
      await revokedPage.goto(shareUrl);
      await expect(
        revokedPage.getByRole('heading', { level: 1, name: 'This share link is not available.' }),
      ).toBeVisible();
      await expect(revokedPage.getByRole('button', { name: 'Download document' })).toHaveCount(0);
    } finally {
      await revokedContext.close();
    }

    // Upload and preview an image document.
    await documentsPanel.getByRole('button', { name: 'Upload document' }).click();
    const imageUploadDialog = page.getByRole('dialog', { name: 'Upload document' });
    await expect(imageUploadDialog).toBeVisible();
    await uploadFileViaDialog(imageUploadDialog, {
      title: 'Wound Photo',
      kind: 'OTHER',
      file: { name: 'wound.png', mimeType: 'image/png', buffer: PNG_BYTES },
    });
    await expect(page.getByText('Document uploaded', { exact: true })).toBeVisible();
    await expect(imageUploadDialog).toHaveCount(0);
    const photoRow = documentsPanel.getByRole('listitem').filter({ hasText: 'Wound Photo' }).first();
    await expect(photoRow).toBeVisible();
    await photoRow.getByRole('button', { name: 'View Wound Photo' }).click();
    const imageViewer = page.getByRole('dialog', { name: 'Wound Photo' });
    await expect(imageViewer).toBeVisible();
    const previewImage = imageViewer.getByRole('img', { name: 'Preview of Wound Photo' });
    await expect(previewImage).toBeVisible();
    await expect(previewImage).toHaveAttribute('src', /^blob:/);
    await imageViewer.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(imageViewer).toHaveCount(0);
  } finally {
    await doctorDocs.context.close();
  }

  // Receptionist sees only consent/identity documents and cannot share.
  const reception = await newSignedInContext(
    browser,
    fixtures.labReception.email,
    fixtures.password,
    `/app/patients/${patient.id}`,
  );
  try {
    const { page } = reception;
    await expect(page.getByRole('heading', { level: 1, name: patient.fullName })).toBeVisible();
    const documentsPanel = page.locator('section[aria-labelledby="patient-documents-heading"]');
    await expect(documentsPanel.getByRole('heading', { name: 'Patient documents' })).toBeVisible();
    await expect(documentsPanel.getByText('Referral Letter', { exact: true })).toHaveCount(0);
    await expect(documentsPanel.getByText('CBC Lab Report', { exact: true })).toHaveCount(0);

    await documentsPanel.getByRole('button', { name: 'Upload document' }).click();
    const uploadDialog = page.getByRole('dialog', { name: 'Upload document' });
    await expect(uploadDialog).toBeVisible();
    const kindOptions = uploadDialog.locator('#document-upload-kind option');
    await expect(kindOptions).toHaveCount(2);
    await expect(kindOptions.nth(0)).toHaveText('Consent form');
    await expect(kindOptions.nth(1)).toHaveText('Identity document');
    await uploadFileViaDialog(uploadDialog, {
      title: 'Consent Form',
      kind: 'CONSENT',
      file: { name: 'consent.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES },
    });
    await expect(page.getByText('Document uploaded', { exact: true })).toBeVisible();
    await expect(uploadDialog).toHaveCount(0);

    const consentRow = documentsPanel.getByRole('listitem').filter({ hasText: 'Consent Form' }).first();
    await expect(consentRow).toBeVisible();
    await expect(consentRow.getByRole('button', { name: 'View Consent Form' })).toBeVisible();
    await expect(consentRow.getByRole('button', { name: 'Download Consent Form' })).toBeVisible();
    await expect(consentRow.getByRole('button', { name: 'Delete Consent Form' })).toBeVisible();
    await expect(documentsPanel.getByRole('button', { name: /^Share / })).toHaveCount(0);
  } finally {
    await reception.context.close();
  }
});
