import { UserFacingHttpError } from '../../errors/errors';
import { dataGet, isRecord } from '../../http/encoding';
import type { HunguDiscussClient, HunguPageRange } from '../../hungu/hunguApis';
import type { HunguPayloadResult } from '../../hungu/types';
import type { AltUUDatabase } from '../../db/types';
import { findBlockedReasons } from './blockedContents';
import {
  htmlSpecialChars,
  isSet,
  nl2br,
  normalizeInput,
  phpBool,
  phpInt,
  phpString,
} from './php';
import type {
  AttachmentViewModel,
  BoardListViewModel,
  CreatePostInput,
  DiscussMutationPayload,
  NodeListViewModel,
  PostListViewModel,
  PostViewModel,
  UpdatePostInput,
  WhisperViewModel,
} from './types';

export interface DiscussServicesDeps {
  client: HunguDiscussClient;
  db: AltUUDatabase;
  /**
   * Legacy `Purifier::clean` (config/purifier.php, `default` profile) for post
   * bodies. Injected so core does not depend on the course domain's sanitizer.
   */
  sanitizeHtml: (html: string) => string;
  /**
   * Run `action` with the HUNGU session entered into `courseId`, then restore
   * the course that was current. `add-course-post` looks the board up in that
   * session course; a 共用版 board is not the course the user is viewing
   * (issue #11). Wired to course `withSessionCourse` in the composition root.
   */
  withSessionCourse: <T>(
    courseId: string,
    action: () => Promise<T>,
  ) => Promise<T>;
}

type Row = Record<string, unknown>;

const PAGE_SIZE = 200;
/** HUNGU is known to serve pages this long, so a shorter page is the last one. */
const SHORTEST_FULL_PAGE = 50;
/** Rows re-requested with each next page, so shifting rows leave no gap. */
const PAGE_OVERLAP = 5;
const WHISPER_CONCURRENCY = 4;

function bad(message: string): never {
  throw new UserFacingHttpError(400, message);
}

/**
 * HUNGU answers a rejected post with HTTP 200 and a non-zero `code`; the
 * official app alerts on it (`discuss.postFail`), legacy passed it through.
 */
function assertAccepted(
  payload: Record<string, unknown>,
  failureMessage: string,
): Record<string, unknown> {
  if (payload.code !== 0) {
    const reason =
      typeof payload.message === 'string' && payload.message !== ''
        ? `（${payload.message}）`
        : '';

    throw new UserFacingHttpError(502, `${failureMessage}${reason}`);
  }

  return payload;
}

/** `Arr::get($payload, 'data.list', Arr::get($payload, 'data', []))` as rows. */
function payloadRows(payload: Record<string, unknown>): unknown[] {
  const list = dataGet(payload, 'data.list');
  const rows = list !== undefined ? list : (dataGet(payload, 'data') ?? []);

  return Array.isArray(rows) ? rows : [];
}

/**
 * Every row of a paged HUNGU list (the legacy app stopped at the first 50).
 * HUNGU reports no total, so pages are read until one is short or brings
 * nothing new.
 */
async function fetchAllRows(
  fetchPage: (range: HunguPageRange) => Promise<HunguPayloadResult>,
  keyOf: (row: Row) => string,
): Promise<Row[]> {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let offset = 0;

  for (;;) {
    const { payload } = await fetchPage({ offset, size: PAGE_SIZE });
    const page = payloadRows(payload).map(
      (entry) => (isRecord(entry) ? entry : {}) as Row,
    );
    const fresh = page.filter((row) => !seen.has(keyOf(row)));

    rows.push(...fresh);
    fresh.forEach((row) => seen.add(keyOf(row)));

    if (page.length < SHORTEST_FULL_PAGE || fresh.length === 0) {
      return rows;
    }

    offset = Math.max(0, rows.length - PAGE_OVERLAP);
  }
}

function optionalString(value: unknown): string | null {
  return value === null || value === undefined ? null : phpString(value);
}

/**
 * Discuss forum operations: ports of the legacy Discuss actions plus the
 * validation of the Discuss*Controller classes.
 */
export function createDiscussServices(deps: DiscussServicesDeps) {
  const { client, db, sanitizeHtml, withSessionCourse } = deps;

  async function fetchWhispers(
    boardId: string,
    postNode: string,
  ): Promise<WhisperViewModel[]> {
    const { payload } = await client.fetchWhispers(boardId, postNode);

    return payloadRows(payload).map((entry): WhisperViewModel => {
      const whisper = (isRecord(entry) ? entry : {}) as Row;

      return {
        wid: isSet(whisper, 'wid') ? phpString(whisper.wid) : null,
        sid: isSet(whisper, 'sid') ? phpString(whisper.sid) : null,
        creator: isSet(whisper, 'creator') ? phpString(whisper.creator) : null,
        realname: isSet(whisper, 'realname')
          ? phpString(whisper.realname)
          : null,
        content: (whisper.content as string | undefined) ?? null,
        createTime: isSet(whisper, 'create_time')
          ? phpString(whisper.create_time)
          : null,
        createTimeDescription: isSet(whisper, 'create_time_description')
          ? phpString(whisper.create_time_description)
          : null,
        canDelete: isSet(whisper, 'can_delete')
          ? phpBool(whisper.can_delete)
          : null,
      };
    });
  }

  function mapAttachments(post: Row): AttachmentViewModel[] {
    const attachments =
      post.attachment !== undefined
        ? post.attachment
        : (post.attachments ?? []);

    if (!Array.isArray(attachments)) {
      return [];
    }

    const result: AttachmentViewModel[] = [];

    for (const attachment of attachments) {
      if (!isRecord(attachment) || Array.isArray(attachment)) {
        continue;
      }

      const item = attachment as Row;

      result.push({
        filename: isSet(item, 'filename')
          ? phpString(item.filename)
          : isSet(item, 'name')
            ? phpString(item.name)
            : null,
        href: isSet(item, 'href')
          ? phpString(item.href)
          : isSet(item, 'url')
            ? phpString(item.url)
            : null,
      });
    }

    return result;
  }

  return {
    async listBoards(courseId: string): Promise<BoardListViewModel> {
      if (courseId === '') {
        bad('Course ID is required');
      }

      const { payload } = await client.fetchBoardList(courseId);

      return {
        courseId,
        boards: payloadRows(payload).map((entry) => {
          const board = (isRecord(entry) ? entry : {}) as Row;

          return {
            boardId: phpString(board.board_id),
            boardName: phpString(board.board_name ?? board.title),
            allowPost: isSet(board, 'is_bulletin')
              ? !phpBool(board.is_bulletin)
              : false,
            hasNewPost: isSet(board, 'read_flag')
              ? !phpBool(board.read_flag)
              : false,
            subjectCount: isSet(board, 'subject_cnt')
              ? phpInt(board.subject_cnt)
              : null,
          };
        }),
      };
    },

    async listNodes(
      courseId: string,
      boardId: string,
      keyword = '',
    ): Promise<NodeListViewModel> {
      if (courseId === '' || boardId === '') {
        bad('Course ID and Board ID are required');
      }

      const rows = await fetchAllRows(
        (range) => client.fetchBoardNodeList(boardId, keyword, range),
        (node) => phpString(node.node),
      );
      const blocked = await findBlockedReasons(
        db,
        boardId,
        rows
          .map((node) => phpString(node.node))
          .filter((nodeId) => nodeId !== ''),
      );

      return {
        courseId,
        boardId,
        nodes: rows.map((node) => {
          const nodeId = phpString(node.node);
          const blockedReason = blocked.get(nodeId) ?? null;

          return {
            node: nodeId,
            subject: phpString(node.subject),
            isRead: phpBool(node.read),
            poster: isSet(node, 'realname') ? phpString(node.realname) : null,
            repliesCount: isSet(node, 'reply') ? phpInt(node.reply) : null,
            likesCount: isSet(node, 'push') ? phpInt(node.push) : null,
            isBlocked: blockedReason !== null,
            blockedReason,
          };
        }),
      };
    },

    async listPosts(
      courseId: string,
      boardId: string,
      nodeId: string,
    ): Promise<PostListViewModel> {
      if (courseId === '' || boardId === '' || nodeId === '') {
        bad('Course ID, Board ID, and Node ID are required');
      }

      const rows = await fetchAllRows(
        (range) => client.fetchBoardReplyList(boardId, nodeId, range),
        (post) => JSON.stringify([post.node, post.floor]),
      );
      const nodeOf = (post: Row): string | null =>
        typeof post.node === 'string' && post.node !== '' ? post.node : null;
      const blocked = await findBlockedReasons(
        db,
        boardId,
        rows.map(nodeOf).filter((id): id is string => id !== null),
      );
      const posts: PostViewModel[] = [];
      const whisperCountOf = (post: Row): number =>
        isSet(post, 'whispercnt') ? phpInt(post.whispercnt) : 0;
      const whispersByNode = new Map<string, WhisperViewModel[]>();
      const whisperedNodes = rows
        .filter((post) => whisperCountOf(post) > 0)
        .map(nodeOf)
        .filter((id): id is string => id !== null);

      for (let i = 0; i < whisperedNodes.length; i += WHISPER_CONCURRENCY) {
        await Promise.all(
          whisperedNodes.slice(i, i + WHISPER_CONCURRENCY).map(async (id) => {
            whispersByNode.set(id, await fetchWhispers(boardId, id));
          }),
        );
      }

      for (const [index, post] of rows.entries()) {
        const postNode = nodeOf(post);
        const whisperCount = whisperCountOf(post);
        const whispers =
          postNode !== null ? (whispersByNode.get(postNode) ?? []) : [];
        const blockedReason =
          postNode !== null ? (blocked.get(postNode) ?? null) : null;

        posts.push({
          floor: phpInt(post.floor ?? index + 1),
          node: postNode,
          subject: typeof post.subject === 'string' ? post.subject : null,
          content:
            typeof post.content === 'string'
              ? sanitizeHtml(post.content)
              : null,
          poster: optionalString(post.poster),
          realname: optionalString(post.realname),
          postDate: optionalString(post.post_date),
          push: isSet(post, 'push') ? phpInt(post.push) : 0,
          liked: isSet(post, 'i_pushed') ? phpBool(post.i_pushed) : false,
          whisperCount,
          whispers,
          attachments: mapAttachments(post),
          isBlocked: blockedReason !== null,
          blockedReason,
        });
      }

      return { courseId, boardId, nodeId, posts };
    },

    async createPost(input: CreatePostInput): Promise<DiscussMutationPayload> {
      const courseId = normalizeInput(input.courseId) ?? '';
      const boardId = normalizeInput(input.boardId) ?? '';
      const subject = normalizeInput(input.subject) ?? '';
      const content = normalizeInput(input.content) ?? '';

      if (
        courseId === '' ||
        boardId === '' ||
        subject === '' ||
        content === ''
      ) {
        bad('cid, bid, subject and content are required');
      }

      return withSessionCourse(courseId, async () => {
        const result = await client.createPost({
          boardId,
          subject,
          content: nl2br(htmlSpecialChars(content)),
          replyContent: normalizeInput(input.replyContent),
          replyPostId: normalizeInput(input.replyPostId),
          attaches: (input.attaches ?? []) as never[],
        });

        return assertAccepted(result.payload, '發佈失敗，請稍後再試');
      });
    },

    async updatePost(
      postId: string,
      input: UpdatePostInput,
    ): Promise<DiscussMutationPayload> {
      if (postId === '') {
        bad('postId is required');
      }

      const subject = normalizeInput(input.subject);
      const content = normalizeInput(input.content);

      if (subject === null && content === null) {
        bad('subject or content is required');
      }

      const result = await client.updatePost({
        postId,
        subject,
        content,
        attaches: (input.attaches ?? []) as never[],
      });

      return assertAccepted(result.payload, '更新失敗，請稍後再試');
    },

    async deletePost(postId: string): Promise<DiscussMutationPayload> {
      if (postId === '') {
        bad('postId is required');
      }

      return assertAccepted(
        (await client.deletePost(postId)).payload,
        '刪除失敗，請稍後再試',
      );
    },

    async likePost(
      boardId: string,
      nodeId: string,
    ): Promise<DiscussMutationPayload> {
      if (boardId === '' || nodeId === '') {
        bad('bid and nodeId are required');
      }

      return (await client.likePost(boardId, nodeId)).payload;
    },

    async unlikePost(
      boardId: string,
      nodeId: string,
    ): Promise<DiscussMutationPayload> {
      if (boardId === '' || nodeId === '') {
        bad('bid and nodeId are required');
      }

      return (await client.unlikePost(boardId, nodeId)).payload;
    },

    async createWhisper(
      boardId: string,
      nodeId: string,
      content: string,
    ): Promise<DiscussMutationPayload> {
      const cleaned = normalizeInput(content) ?? '';

      if (boardId === '' || nodeId === '' || cleaned === '') {
        bad('bid, nid and content are required');
      }

      return (
        await client.createWhisper(
          boardId,
          nodeId,
          nl2br(htmlSpecialChars(cleaned)),
        )
      ).payload;
    },

    async updateWhisper(
      boardId: string,
      nodeId: string,
      whisperId: string,
      content: string,
    ): Promise<DiscussMutationPayload> {
      const cleaned = normalizeInput(content) ?? '';

      if (
        boardId === '' ||
        nodeId === '' ||
        whisperId === '' ||
        cleaned === ''
      ) {
        bad('bid, nid, wid and content are required');
      }

      return (
        await client.updateWhisper(
          boardId,
          nodeId,
          whisperId,
          nl2br(htmlSpecialChars(cleaned)),
        )
      ).payload;
    },

    async deleteWhisper(
      boardId: string,
      nodeId: string,
      whisperId: string,
    ): Promise<DiscussMutationPayload> {
      if (boardId === '' || nodeId === '' || whisperId === '') {
        bad('bid, nid and wid are required');
      }

      return (await client.deleteWhisper(boardId, nodeId, whisperId)).payload;
    },

    async setForumRead(postId: string): Promise<DiscussMutationPayload> {
      if (postId === '') {
        bad('postId is required');
      }

      return (await client.setForumRead(postId)).payload;
    },
  };
}

export type DiscussServices = ReturnType<typeof createDiscussServices>;
