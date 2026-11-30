// Properly typed declarations for @aws-sdk/client-s3
// Only includes the types actually used by the codebase

declare module '@aws-sdk/client-s3' {
  export class S3Client {
    constructor(config: S3ClientConfig);
    send<InputType extends object, OutputType>(command: Command<InputType, OutputType>): Promise<OutputType>;
    destroy(): void;
  }

  export interface S3ClientConfig {
    // region is required by AWS SDK but this codebase passes it explicitly
    // before spreading additional config, so we make it optional here
    region?: string;
    endpoint?: string;
    credentials?: AwsCredentials;
    forcePathStyle?: boolean;
    [key: string]: unknown;
  }

  export interface AwsCredentials {
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
  }

  export class Command<InputType extends object, _OutputType> {
    readonly input: InputType;
    constructor(input: InputType);
  }

  export class PutObjectCommand extends Command<PutObjectCommandInput, PutObjectCommandOutput> {
    constructor(input: PutObjectCommandInput);
  }

  export class GetObjectCommand extends Command<GetObjectCommandInput, GetObjectCommandOutput> {
    constructor(input: GetObjectCommandInput);
  }

  export class DeleteObjectCommand extends Command<DeleteObjectCommandInput, DeleteObjectCommandOutput> {
    constructor(input: DeleteObjectCommandInput);
  }

  export interface PutObjectCommandInput {
    Bucket: string;
    Key: string;
    Body: Readable | Blob | Buffer | string | Uint8Array;
    ContentType?: string;
    ContentLength?: number;
    ACL?: string;
    ServerSideEncryption?: string;
    [key: string]: unknown;
  }

  export interface PutObjectCommandOutput {
    $metadata: { httpStatusCode: number; requestId: string; extendedRequestId?: string };
    ETag?: string;
    VersionId?: string;
  }

  export interface GetObjectCommandInput {
    Bucket: string;
    Key: string;
    Range?: string;
    ResponseContentDisposition?: string;
    [key: string]: unknown;
  }

  export interface GetObjectCommandOutput {
    $metadata: { httpStatusCode: number; requestId: string; extendedRequestId?: string };
    Body?: Readable | Blob | { transformToByteArray(): Promise<Uint8Array> };
    ContentType?: string;
    ContentLength?: number;
    LastModified?: Date;
    ETag?: string;
  }

  export interface DeleteObjectCommandInput {
    Bucket: string;
    Key: string;
    [key: string]: unknown;
  }

  export interface DeleteObjectCommandOutput {
    $metadata: { httpStatusCode: number; requestId: string; extendedRequestId?: string };
  }
}

declare module '@aws-sdk/s3-request-presigner' {
  export function getSignedUrl(
    client: Pick<import('@aws-sdk/client-s3').S3Client, 'send'>,
    command: import('@aws-sdk/client-s3').Command<unknown, unknown>,
    options?: { expiresIn?: number }
  ): Promise<string>;
}

// Extend the S3Client to have proper send method inference
declare module '@aws-sdk/client-s3' {
  interface S3Client {
    send(command: PutObjectCommand): Promise<PutObjectCommandOutput>;
    send(command: GetObjectCommand): Promise<GetObjectCommandOutput>;
    send(command: DeleteObjectCommand): Promise<DeleteObjectCommandOutput>;
  }
}