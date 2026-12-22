using System.Collections.Generic;
using System.Security.Claims;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Connections.Features;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.SignalR;
using NSubstitute;
using NUnit.Framework;
using SIL.XForge.DataAccess;
using SIL.XForge.Models;
using SIL.XForge.Realtime;
using SIL.XForge.Scripture.Models;
using SIL.XForge.Scripture.Realtime;
using SIL.XForge.Services;
using SIL.XForge.Utils;

namespace SIL.XForge.Scripture.Services;

/// <summary>
/// Tests who may subscribe to a project's notifications. The checks are in <see cref="NotificationHubBase{T}"/>.
/// </summary>
[TestFixture]
public class NotificationHubTests
{
    private const string Project01 = "project01";
    private const string Connection01 = "connection01";
    private const string ParatextUser = "paratextUser";
    private const string CommunityChecker = "communityChecker";
    private const string NonMember = "nonMember";

    [Test]
    public async Task SubscribeToProject_ParatextUser_Subscribes()
    {
        var env = new TestEnvironment(ParatextUser, SystemRole.User);

        await env.Hub.SubscribeToProject(Project01);

        await env.Groups.Received(1).AddToGroupAsync(Connection01, Project01);
    }

    [Test]
    public async Task SubscribeToProject_ServalAdminNotOnProject_Subscribes()
    {
        var env = new TestEnvironment(NonMember, SystemRole.ServalAdmin);

        await env.Hub.SubscribeToProject(Project01);

        await env.Groups.Received(1).AddToGroupAsync(Connection01, Project01);
    }

    [TestCase(NonMember, SystemRole.User)]
    [TestCase(NonMember, SystemRole.SystemAdmin)]
    [TestCase(CommunityChecker, SystemRole.User)]
    public async Task SubscribeToProject_NoParatextRoleOrServalAdmin_Forbidden(string userId, string systemRole)
    {
        var env = new TestEnvironment(userId, systemRole);

        await Assert.ThrowsAsync<ForbiddenException>(() => env.Hub.SubscribeToProject(Project01));

        await env.Groups.DidNotReceiveWithAnyArgs().AddToGroupAsync(default!, default!);
    }

    [Test]
    public async Task SubscribeToProject_ServalAdminProjectMissing_NotFound()
    {
        var env = new TestEnvironment(NonMember, SystemRole.ServalAdmin);

        await Assert.ThrowsAsync<DataNotFoundException>(() => env.Hub.SubscribeToProject("missingProject"));

        await env.Groups.DidNotReceiveWithAnyArgs().AddToGroupAsync(default!, default!);
    }

    private class TestEnvironment
    {
        public TestEnvironment(string userId, string systemRole)
        {
            var realtimeService = new SFMemoryRealtimeService();
            realtimeService.AddRepository(
                "sf_projects",
                OTType.Json0,
                new MemoryRepository<SFProject>([
                    new SFProject
                    {
                        Id = Project01,
                        UserRoles = new Dictionary<string, string>
                        {
                            [ParatextUser] = SFProjectRole.Translator,
                            [CommunityChecker] = SFProjectRole.CommunityChecker,
                        },
                    },
                ])
            );

            var httpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(
                    new ClaimsIdentity([
                        new Claim(XFClaimTypes.UserId, userId),
                        new Claim(XFClaimTypes.Role, systemRole),
                    ])
                ),
            };
            // Context.GetHttpContext() reads the HTTP context from this connection feature
            var httpContextFeature = Substitute.For<IHttpContextFeature>();
            httpContextFeature.HttpContext.Returns(httpContext);
            var features = new FeatureCollection();
            features.Set(httpContextFeature);
            var context = Substitute.For<HubCallerContext>();
            context.ConnectionId.Returns(Connection01);
            context.Features.Returns(features);

            Groups = Substitute.For<IGroupManager>();
            Hub = new NotificationHub(realtimeService) { Context = context, Groups = Groups };
        }

        public IGroupManager Groups { get; }
        public NotificationHub Hub { get; }
    }
}
