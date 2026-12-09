/**
 * Terms of Service page — TEST FIXTURE.
 *
 * This is a fixture for development and testing only. The official Terms of Service
 * must be approved by the owner and deployed through the legal approval process.
 * Do not use this fixture for production legal acceptance.
 */

export const metadata = {
  title: 'Terms of Service (Fixture) | Truevine Voice',
  description: 'Test fixture for Terms of Service',
};

export default function TermsOfServicePage(): React.JSX.Element {
  return (
    <main className="legal-page">
      <div className="notice notice-warning" role="alert">
        <strong>TEST FIXTURE — NOT FOR PRODUCTION USE</strong>
        <p>This document is a development fixture. The official Terms of Service must be approved by the owner.</p>
      </div>

      <article>
        <header>
          <h1>Terms of Service (Fixture)</h1>
          <p className="legal-meta">Fixture version — Last updated: December 2026</p>
        </header>

        <section>
          <h2>1. Agreement to Terms</h2>
          <p>
            By accessing or using Truevine Voice (the &ldquo;Service&rdquo;), you agree to be bound by these Terms
            of Service (&ldquo;Terms&rdquo;). If you disagree with any part of these Terms, you may not access
            the Service.
          </p>
        </section>

        <section>
          <h2>2. Description of Service</h2>
          <p>
            Truevine Voice is an automated voice engagement platform that enables organizations to
            send voice calls to their contacts for reminders, announcements, and customer updates.
            The Service includes the web application, APIs, and any related software, documentation,
            and services.
          </p>
        </section>

        <section>
          <h2>3. Accounts</h2>
          <ul>
            <li>
              <strong>Registration:</strong> You must provide accurate and complete information when
              creating an account. You are responsible for maintaining the security of your account
              and password.
            </li>
            <li>
              <strong>Organization:</strong> Each account belongs to an organization. The first user
              to register becomes the Organization Owner with full administrative privileges.
            </li>
            <li>
              <strong>Verification:</strong> You must verify your email address before accessing the
              Service. Verification links expire after 24 hours.
            </li>
          </ul>
        </section>

        <section>
          <h2>4. Acceptable Use</h2>
          <p>You agree not to use the Service to:</p>
          <ul>
            <li>Send unsolicited commercial communications (spam)</li>
            <li>Violate any applicable laws or regulations</li>
            <li>Infringe intellectual property rights</li>
            <li>Harass, abuse, or harm others</li>
            <li>Transmit malicious code or viruses</li>
            <li>Attempt to gain unauthorized access to systems</li>
          </ul>
        </section>

        <section>
          <h2>5. Voice Campaigns</h2>
          <p>
            You are responsible for the content of your voice campaigns and for obtaining any
            required consents from recipients under applicable laws (including data protection and
            telecommunications regulations). Truevine Voice does not review campaign content before
            delivery.
          </p>
        </section>

        <section>
          <h2>6. Fees and Payment</h2>
          <p>
            Fees for the Service are as described in the pricing page. All amounts are in the
            specified currency. You are responsible for all taxes applicable to your use of the
            Service. Failure to pay may result in suspension of the Service.
          </p>
        </section>

        <section>
          <h2>7. Intellectual Property</h2>
          <p>
            The Service and its original content, features, and functionality are owned by Truevine
            Cloud and are protected by international copyright, trademark, patent, trade secret, and
            other intellectual property laws.
          </p>
        </section>

        <section>
          <h2>8. Termination</h2>
          <p>
            We may terminate or suspend your account and access to the Service immediately, without
            prior notice or liability, for any reason, including breach of these Terms. Upon
            termination, your right to use the Service ceases immediately.
          </p>
        </section>

        <section>
          <h2>9. Disclaimer of Warranties</h2>
          <p>
            The Service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of any kind,
            whether express or implied, including but not limited to implied warranties of
            merchantability, fitness for a particular purpose, non-infringement, or course of
            performance.
          </p>
        </section>

        <section>
          <h2>10. Limitation of Liability</h2>
          <p>
            In no event shall Truevine Cloud, its directors, employees, partners, agents, suppliers,
            or affiliates be liable for any indirect, incidental, special, consequential, or punitive
            damages, including without limitation, loss of profits, data, use, goodwill, or other
            intangible losses, resulting from your use of or inability to use the Service.
          </p>
        </section>

        <section>
          <h2>11. Governing Law</h2>
          <p>
            These Terms shall be governed by and construed in accordance with the laws of Uganda,
            without regard to its conflict of law provisions.
          </p>
        </section>

        <section>
          <h2>12. Changes to Terms</h2>
          <p>
            We may modify these Terms at any time. If a revision is material, we will provide at
            least 30 days&apos; notice prior to the new terms taking effect. Continued use of the Service
            after changes become effective constitutes acceptance of the new Terms.
          </p>
        </section>

        <section>
          <h2>13. Contact Us</h2>
          <p>
            If you have any questions about these Terms, please contact us at
            <a href="mailto:legal@truevinecloud.com">legal@truevinecloud.com</a>.
          </p>
        </section>
      </article>
    </main>
  );
}
