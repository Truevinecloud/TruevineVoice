/**
 * Privacy Policy page — TEST FIXTURE.
 *
 * This is a fixture for development and testing only. The official Privacy Policy
 * must be approved by the owner and deployed through the legal approval process.
 * Do not use this fixture for production legal acceptance.
 */

export const metadata = {
  title: 'Privacy Policy (Fixture) | Truevine Voice',
  description: 'Test fixture for Privacy Policy',
};

export default function PrivacyPolicyPage(): React.JSX.Element {
  return (
    <main className="legal-page">
      <div className="notice notice-warning" role="alert">
        <strong>TEST FIXTURE — NOT FOR PRODUCTION USE</strong>
        <p>This document is a development fixture. The official Privacy Policy must be approved by the owner.</p>
      </div>

      <article>
        <header>
          <h1>Privacy Policy (Fixture)</h1>
          <p className="legal-meta">Fixture version — Last updated: December 2026</p>
        </header>

        <section>
          <h2>1. Introduction</h2>
          <p>
            Truevine Cloud (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) is committed to protecting your privacy. This Privacy
            Policy explains how we collect, use, disclose, and safeguard your information when you
            use Truevine Voice (the &ldquo;Service&rdquo;). Please read this policy carefully. If you do not
            agree with our practices, please do not use the Service.
          </p>
        </section>

        <section>
          <h2>2. Information We Collect</h2>
          <h3>Personal Data</h3>
          <p>We collect information you provide directly to us:</p>
          <ul>
            <li>Account information: name, email address, password (hashed)</li>
            <li>Organization information: organization name, slug</li>
            <li>Contact information: phone numbers, names (for voice campaigns)</li>
            <li>Communication preferences</li>
          </ul>

          <h3>Usage Data</h3>
          <p>We automatically collect certain information:</p>
          <ul>
            <li>IP address, browser type, operating system</li>
            <li>Pages visited, time spent, actions taken</li>
            <li>Campaign delivery data: call status, duration, timestamps</li>
          </ul>
        </section>

        <section>
          <h2>3. How We Use Your Information</h2>
          <p>We use the information we collect to:</p>
          <ul>
            <li>Provide, maintain, and improve the Service</li>
            <li>Process voice campaigns and deliver calls</li>
            <li>Send transactional emails (verification, password reset, notifications)</li>
            <li>Respond to your inquiries and provide support</li>
            <li>Monitor and analyze usage trends</li>
            <li>Detect and prevent fraud and abuse</li>
            <li>Comply with legal obligations</li>
          </ul>
        </section>

        <section>
          <h2>4. Data Sharing and Disclosure</h2>
          <p>We do not sell your personal data. We may share information:</p>
          <ul>
            <li>
              <strong>With service providers:</strong> Third parties that perform services on our
              behalf (e.g., cloud hosting, email delivery, telephony providers)
            </li>
            <li>
              <strong>For legal reasons:</strong> When required by law, court order, or to protect
              our rights and safety
            </li>
            <li>
              <strong>Business transfers:</strong> In connection with a merger, acquisition, or
              sale of assets
            </li>
            <li>
              <strong>With your consent:</strong> When you explicitly agree to share data
            </li>
          </ul>
        </section>

        <section>
          <h2>5. Data Retention</h2>
          <p>
            We retain your personal data only as long as necessary for the purposes described in
            this policy. Account data is retained while your account is active. Campaign data is
            retained for analytics and compliance. You may request deletion of your account data
            subject to legal retention requirements.
          </p>
        </section>

        <section>
          <h2>6. Data Security</h2>
          <p>
            We implement appropriate technical and organizational measures to protect your data
            against unauthorized access, alteration, disclosure, or destruction. However, no
            internet transmission or electronic storage is 100% secure.
          </p>
        </section>

        <section>
          <h2>7. Your Rights</h2>
          <p>Depending on your jurisdiction, you may have the right to:</p>
          <ul>
            <li>Access your personal data</li>
            <li>Rectify inaccurate data</li>
            <li>Erase your data (&ldquo;right to be forgotten&rdquo;)</li>
            <li>Restrict or object to processing</li>
            <li>Data portability</li>
            <li>Withdraw consent (where processing is based on consent)</li>
          </ul>
          <p>To exercise these rights, contact us at <a href="mailto:privacy@truevinecloud.com">privacy@truevinecloud.com</a>.</p>
        </section>

        <section>
          <h2>8. International Transfers</h2>
          <p>
            Your data may be transferred to and processed in countries other than your own. We
            ensure appropriate safeguards are in place, such as standard contractual clauses, for
            any cross-border transfers.
          </p>
        </section>

        <section>
          <h2>9. Children&apos;s Privacy</h2>
          <p>
            The Service is not intended for individuals under 18. We do not knowingly collect
            personal data from children. If you believe we have collected data from a minor, please
            contact us immediately.
          </p>
        </section>

        <section>
          <h2>10. Changes to This Policy</h2>
          <p>
            We may update this Privacy Policy from time to time. We will notify you of any material
            changes by posting the new policy on this page and updating the &ldquo;Last updated&rdquo; date.
          </p>
        </section>

        <section>
          <h2>11. Contact Us</h2>
          <p>
            If you have questions about this Privacy Policy or our data practices, please contact
            our Data Protection Officer at <a href="mailto:privacy@truevinecloud.com">privacy@truevinecloud.com</a>.
          </p>
        </section>
      </article>
    </main>
  );
}
