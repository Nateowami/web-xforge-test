using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Paratext.Data;
using Paratext.Data.ProjectFileAccess;
using Paratext.Data.ProjectSettingsAccess;
using SIL.Scripture;
using SIL.XForge.Scripture.Models;
using SIL.XForge.Services;

namespace SIL.XForge.Scripture.Services;

/// <summary>
/// A class that can be used to get a ScrText without using a cache. This class is not
/// related by inheritance or type to ScrTextCollection.
/// </summary>
public class LazyScrTextCollection : IScrTextCollection
{
    /// <summary> Path of directory containing projects. </summary>
    private string _settingsDirectory = string.Empty;

    internal IFileSystemService FileSystemService { get; set; } = new FileSystemService();

    /// <summary> Set the directory to the folder containing Paratext projects. </summary>
    public void Initialize(string projectsPath)
    {
        _settingsDirectory = projectsPath;
        // Initialize so that Paratext.Data can find settings files
        ScrTextCollection.Implementation = new SFScrTextCollection();
        ScrTextCollection.Initialize(projectsPath);
        // Allow use of custom versification systems
        Versification.Table.Implementation = new SFVersificationTable(GetVersificationOwner, GetCustomVersification);
    }

    /// <summary>
    /// Get a ScrText for a given user from the data for a paratext project with the target project ID and type. Not to
    /// be confused with ParatextData ScrTextCollection.FindById, which this is not an override of.
    /// </summary>
    /// <param name="ptUsername"> The username of the user retrieving the ScrText. </param>
    /// <param name="projectId"> The ID of the target project. </param>
    public ScrText? FindById(string ptUsername, string? projectId)
    {
        // Get the path to the project
        string? projectPath = GetProjectPath(projectId);
        if (projectId is null || projectPath is null)
            return null;

        // Get the project name from the settings file
        ProjectSettings? settings = ReadSettings(projectPath);
        if (settings is null || string.IsNullOrEmpty(settings.Name))
            return null;

        ScrText scrText = CreateScrText(
            ptUsername,
            new ProjectName { ProjectPath = projectPath, ShortName = settings.Name }
        );

        // A derived translation uses its base project's versification. Only the versification type is set here, as
        // setting a customized versification would store it as Unknown. The SFVersificationTable resolves the same
        // owner, and applies its customizations, when the versification is loaded.
        SFVersificationTable.VersificationOwner owner = GetVersificationOwner(projectId, settings);
        if (owner.ProjectId != projectId)
            scrText.Settings.Versification = new ScrVers(owner.Type);

        // Return the Scripture Text object
        return scrText;
    }

    public virtual ResourceScrText CreateResourceScrText(
        string ptUsername,
        ProjectName projectName,
        IZippedResourcePasswordProvider passwordProvider
    )
    {
        var associatedUser = new SFParatextUser(ptUsername);
        return new ResourceScrText(projectName, associatedUser, passwordProvider);
    }

    protected internal virtual ScrText CreateScrText(string ptUsername, ProjectName projectName)
    {
        var associatedUser = new SFParatextUser(ptUsername);
        return new ScrText(projectName, associatedUser);
    }

    /// <summary>
    /// Gets the full path to the project.
    /// </summary>
    /// <param name="projectId">The Paratext project identifier.</param>
    /// <returns>The full path to the project, or null if it does not exist.</returns>
    private string? GetProjectPath(string? projectId)
    {
        if (projectId is null)
            return null;
        string projectPath = Path.Join(_settingsDirectory, projectId, "target");
        return !FileSystemService.DirectoryExists(projectPath) ? null : projectPath;
    }

    /// <summary>
    /// Gets the path to the settings file.
    /// </summary>
    /// <param name="projectPath">The project path.</param>
    /// <returns>The path to the settings file, or null if missing.</returns>
    private string? GetSettingsFilePath(string projectPath)
    {
        string? settingsFile = Path.Join(projectPath, ProjectSettings.fileName);
        if (!FileSystemService.FileExists(settingsFile))
        {
            // If this is an older project (most likely a resource), there will be an SSF file
            settingsFile = FileSystemService.EnumerateFiles(projectPath, "*.ssf").FirstOrDefault();
        }

        return settingsFile;
    }

    /// <summary>
    /// Reads the settings file of a project.
    /// </summary>
    /// <param name="projectPath">The project path.</param>
    /// <returns>The project settings, or null if the project has no settings file.</returns>
    private ProjectSettings? ReadSettings(string projectPath)
    {
        string? settingsFile = GetSettingsFilePath(projectPath);
        if (settingsFile is null)
            return null;

        using var reader = new StringReader(FileSystemService.FileReadText(settingsFile));
        return new ProjectSettings(reader);
    }

    /// <summary>
    /// Gets the project whose versification a project uses, and that project's versification type.
    /// </summary>
    /// <param name="projectId">The Paratext project identifier.</param>
    /// <returns>The versification owner, or null if the project or its settings file is not present.</returns>
    private SFVersificationTable.VersificationOwner? GetVersificationOwner(string projectId)
    {
        string? projectPath = GetProjectPath(projectId);
        ProjectSettings? settings = projectPath is null ? null : ReadSettings(projectPath);
        return settings is null ? null : GetVersificationOwner(projectId, settings);
    }

    /// <summary>
    /// Gets the project whose versification a project uses, and that project's versification type.
    /// </summary>
    /// <param name="projectId">The Paratext project identifier.</param>
    /// <param name="settings">The project's settings.</param>
    /// <returns>The versification owner, which is the project itself if it is not a derived translation.</returns>
    /// <remarks>
    /// Paratext uses the base project's versification for a derived translation. The base project may itself be a
    /// derived translation (e.g. a back translation of a daughter translation), so base projects are followed until
    /// one is not derived, or its own base project is not present or was already visited.
    /// </remarks>
    private SFVersificationTable.VersificationOwner GetVersificationOwner(string projectId, ProjectSettings settings)
    {
        HashSet<string> visited = [projectId];
        while (
            settings.TranslationInfo is { IsValidDerivedTranslation: true, BaseProjectGuid: HexId baseProjectId }
            && visited.Add(baseProjectId.Id)
            && GetProjectPath(baseProjectId.Id) is string baseProjectPath
            && ReadSettings(baseProjectPath) is ProjectSettings baseSettings
        )
        {
            projectId = baseProjectId.Id;
            settings = baseSettings;
        }

        return new SFVersificationTable.VersificationOwner(projectId, GetVersificationType(settings));
    }

    /// <summary>
    /// Gets the versification type of a project, without any customizations.
    /// </summary>
    /// <param name="settings">The project's settings.</param>
    /// <returns>The versification type, or English if it is missing or invalid.</returns>
    private static ScrVersType GetVersificationType(ProjectSettings settings)
    {
        if (
            int.TryParse(settings.GetSetting(Setting.Versification), out int versification)
            && Enum.IsDefined((ScrVersType)versification)
            && (ScrVersType)versification != ScrVersType.Unknown
        )
        {
            return (ScrVersType)versification;
        }

        return ScrVersType.English;
    }

    /// <summary>
    /// Gets the custom versification file of a project.
    /// </summary>
    /// <param name="projectId">The Paratext project identifier.</param>
    /// <returns>The path and contents of the custom.vrs file, or null if the project does not have one.</returns>
    private (string Path, string Contents)? GetCustomVersification(string projectId)
    {
        string? projectPath = GetProjectPath(projectId);
        if (projectPath is null)
            return null;

        string customVersificationPath = Path.Join(projectPath, ParatextVersificationTable.customVersFilename);
        if (!FileSystemService.FileExists(customVersificationPath))
            return null;
        return (customVersificationPath, FileSystemService.FileReadText(customVersificationPath));
    }
}
