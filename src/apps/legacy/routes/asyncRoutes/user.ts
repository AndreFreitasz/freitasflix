import { AsyncRoute } from '../../../../components/router/AsyncRoute';
import { AppType } from '../../../../constants/appType';

export const ASYNC_USER_ROUTES: AsyncRoute[] = [
    { path: 'home', type: AppType.Freitas },
    { path: 'titulo', type: AppType.Freitas },
    { path: 'notas', type: AppType.Freitas },
    { path: 'descobrir', type: AppType.Freitas },
    { path: 'catalogo', type: AppType.Freitas },
    { path: 'biblioteca', type: AppType.Freitas },
    { path: 'streamings', type: AppType.Freitas },
    { path: 'mypreferencesmenu', page: 'user/settings' },
    { path: 'quickconnect', page: 'quickConnect' },
    { path: 'search', page: 'search' },
    { path: 'userprofile', page: 'user/userprofile' }
];
