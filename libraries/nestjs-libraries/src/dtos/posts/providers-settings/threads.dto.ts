import { IsBoolean, IsOptional, IsString, MaxLength, Matches } from 'class-validator';
import { JSONSchema } from 'class-validator-jsonschema';

export class ThreadsDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^[^.&]*$/, { message: 'Topic tag cannot contain periods or ampersands' })
  @JSONSchema({
    description: 'One optional Threads topic tag, without the leading #. Maximum 50 characters; no periods or ampersands. Empty means no topic tag.',
  })
  topic_tag?: string;

  @IsOptional()
  @IsBoolean()
  @JSONSchema({
    description:
      'Labels the post as AI generated (Threads shows the "AI info" label). Works for text, image, video and carousel posts.',
  })
  made_with_ai?: boolean;
}
