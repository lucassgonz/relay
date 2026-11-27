import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  HttpCode,
  Inject,
  Injectable,
  Post,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { timingSafeEqual } from 'node:crypto';
import { AppConfig, CONFIG } from '../config';

const ALL_SCOPES = ['events:read', 'events:replay'] as const;
type Scope = (typeof ALL_SCOPES)[number];
const TOKEN_TTL_SECONDS = 900;

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * OAuth 2.0 client-credentials grant (RFC 6749 section 4.4): a machine client trades
 * its id and secret for a short-lived JWT, and only the JWT travels with each request.
 */
@Controller('oauth')
export class TokenController {
  constructor(@Inject(CONFIG) private readonly config: AppConfig, private readonly jwt: JwtService) {}

  @Post('token')
  @HttpCode(200)
  async token(@Body() body: Record<string, string | undefined>) {
    if (body.grant_type !== 'client_credentials') {
      throw new BadRequestException({ error: 'unsupported_grant_type' });
    }
    const ok =
      safeEqual(body.client_id ?? '', this.config.ADMIN_CLIENT_ID) &&
      safeEqual(body.client_secret ?? '', this.config.ADMIN_CLIENT_SECRET);
    if (!ok) throw new UnauthorizedException({ error: 'invalid_client' });

    const requested = (body.scope ?? ALL_SCOPES.join(' ')).split(' ').filter(Boolean);
    const scopes = requested.filter((s): s is Scope => (ALL_SCOPES as readonly string[]).includes(s));
    const access_token = await this.jwt.signAsync(
      { sub: body.client_id, scope: scopes.join(' ') },
      { expiresIn: TOKEN_TTL_SECONDS },
    );
    return { access_token, token_type: 'Bearer', expires_in: TOKEN_TTL_SECONDS, scope: scopes.join(' ') };
  }
}

export const RequireScope = (scope: Scope) => SetMetadata('scope', scope);

@Injectable()
export class ScopeGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const [kind, token] = (req.headers.authorization ?? '').split(' ');
    if (kind !== 'Bearer' || !token) throw new UnauthorizedException();

    let claims: { scope?: string };
    try {
      claims = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException();
    }

    const needed = this.reflector.get<Scope | undefined>('scope', ctx.getHandler());
    if (needed && !(claims.scope ?? '').split(' ').includes(needed)) {
      throw new ForbiddenException(`missing scope ${needed}`);
    }
    return true;
  }
}
