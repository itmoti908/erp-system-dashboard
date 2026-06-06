const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.GMAIL_USER,
    pass: process.env.GMAIL_APP_PASSWORD
  }
});

async function sendRFQEmails(rfqId, shortages, vendorMap) {
  for (const s of shortages) {
    const vendors = vendorMap[s.sku] || [];
    for (const v of vendors) {
      const mailOptions = {
        from: process.env.GMAIL_USER,
        to: v.email,
        subject: `RFQ ${rfqId} – ${s.sku} – ${s.shortage} ${s.uom}`,
        text: `Dear ${v.vendor_name},

We need the following material:

SKU: ${s.sku}
Item: ${s.name}
Quantity: ${s.shortage} ${s.uom}
Required by: ${s.requiredDate}

Please share your best rate, taxes, freight, and lead time.

Regards,
MPI Purchase`
      };

      await transporter.sendMail(mailOptions);
    }
  }
}

module.exports = { sendRFQEmails };
